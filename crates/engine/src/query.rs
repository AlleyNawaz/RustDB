use crate::ast::{
    AggregateFunc, ColumnRef, CompareOp, HavingExpr, HavingPredicate, JoinType, SelectExpr,
    SelectStmt,
};
use crate::catalog::{Database, Row};
use crate::error::{DbError, ErrorKind};
use crate::executor::QueryResult;
use crate::types::{DataType, MAX_JOIN_PROBES, MAX_RESULT_ROWS, OrdValue, Value};
use crate::validate::{
    BoundPredicate, ScopedSchema, TriBool, compare_values_tri, eval_predicate,
    extract_pk_point_lookup, validate_predicate_scoped,
};
use std::collections::{HashMap, HashSet};
use std::ops::Bound;

#[derive(Debug, Clone)]
enum BoundSelectItem {
    Column {
        col_idx: usize,
        out_name: String,
        data_type: DataType,
    },
    Aggregate {
        func: AggregateFunc,
        arg_idx: Option<usize>,
        distinct: bool,
        out_name: String,
        data_type: DataType,
    },
}

#[derive(Debug, Clone)]
enum BoundHavingExpr {
    GroupCol {
        col_idx: usize,
        data_type: DataType,
    },
    Aggregate {
        func: AggregateFunc,
        arg_idx: Option<usize>,
        distinct: bool,
        data_type: DataType,
    },
}

#[derive(Debug, Clone)]
enum BoundHaving {
    Compare {
        left: BoundHavingExpr,
        op: CompareOp,
        value: Value,
    },
    IsNull {
        expr: BoundHavingExpr,
        negated: bool,
    },
    And(Box<BoundHaving>, Box<BoundHaving>),
    Or(Box<BoundHaving>, Box<BoundHaving>),
    Not(Box<BoundHaving>),
}

#[derive(Debug, Clone)]
enum BoundOrderTarget {
    OutputCol(usize),
    ScopeCol(usize),
}

struct BoundJoin {
    join_type: JoinType,
    table_name: String,
    right_col_count: usize,
    on: BoundPredicate,
    equi_pair: Option<(usize, usize)>, // (left_scope_idx, right_local_idx)
}

#[derive(Debug, Clone)]
enum SecondaryIndexPlan {
    Point {
        index_name: String,
        column_name: String,
        key: Value,
        has_residual: bool,
    },
    Range {
        index_name: String,
        column_name: String,
        lower: Bound<OrdValue>,
        upper: Bound<OrdValue>,
        desc: String,
        has_residual: bool,
    },
}

struct SelectPlan {
    base_table: String,
    scope: ScopedSchema,
    joins: Vec<BoundJoin>,
    where_pred: Option<BoundPredicate>,
    pk_lookup: Option<(Value, bool)>,
    secondary_lookup: Option<SecondaryIndexPlan>,
    items: Vec<BoundSelectItem>,
    is_aggregate: bool,
    group_by: Vec<usize>,
    having: Option<BoundHaving>,
    distinct: bool,
    order_by: Vec<(BoundOrderTarget, bool)>,
    limit: Option<usize>,
    offset: Option<usize>,
}

fn extract_secondary_index_plan(
    db: &Database,
    table_name: &str,
    pred: &BoundPredicate,
) -> Option<SecondaryIndexPlan> {
    let table = db.get_table(table_name)?;
    match pred {
        BoundPredicate::Compare { col_idx, op, value } if !value.is_null() => {
            let col_name = &table.schema.columns[*col_idx].name;
            let idx = db.find_index_on(table_name, col_name)?;
            match op {
                CompareOp::Eq => Some(SecondaryIndexPlan::Point {
                    index_name: idx.name.clone(),
                    column_name: col_name.clone(),
                    key: value.clone(),
                    has_residual: false,
                }),
                CompareOp::Gt => Some(SecondaryIndexPlan::Range {
                    index_name: idx.name.clone(),
                    column_name: col_name.clone(),
                    lower: Bound::Excluded(OrdValue(value.clone())),
                    upper: Bound::Unbounded,
                    desc: format!("> {value}"),
                    has_residual: false,
                }),
                CompareOp::GtEq => Some(SecondaryIndexPlan::Range {
                    index_name: idx.name.clone(),
                    column_name: col_name.clone(),
                    lower: Bound::Included(OrdValue(value.clone())),
                    upper: Bound::Unbounded,
                    desc: format!(">= {value}"),
                    has_residual: false,
                }),
                CompareOp::Lt => Some(SecondaryIndexPlan::Range {
                    index_name: idx.name.clone(),
                    column_name: col_name.clone(),
                    lower: Bound::Unbounded,
                    upper: Bound::Excluded(OrdValue(value.clone())),
                    desc: format!("< {value}"),
                    has_residual: false,
                }),
                CompareOp::LtEq => Some(SecondaryIndexPlan::Range {
                    index_name: idx.name.clone(),
                    column_name: col_name.clone(),
                    lower: Bound::Unbounded,
                    upper: Bound::Included(OrdValue(value.clone())),
                    desc: format!("<= {value}"),
                    has_residual: false,
                }),
                CompareOp::NotEq => None,
            }
        }
        BoundPredicate::Between {
            col_idx,
            low,
            high,
            negated: false,
        } if !low.is_null() && !high.is_null() => {
            let col_name = &table.schema.columns[*col_idx].name;
            let idx = db.find_index_on(table_name, col_name)?;
            if OrdValue(low.clone()) > OrdValue(high.clone()) {
                return None;
            }
            Some(SecondaryIndexPlan::Range {
                index_name: idx.name.clone(),
                column_name: col_name.clone(),
                lower: Bound::Included(OrdValue(low.clone())),
                upper: Bound::Included(OrdValue(high.clone())),
                desc: format!("BETWEEN {low} AND {high}"),
                has_residual: false,
            })
        }
        BoundPredicate::And(left, right) => {
            let mark_residual = |p: SecondaryIndexPlan| match p {
                SecondaryIndexPlan::Point {
                    index_name,
                    column_name,
                    key,
                    ..
                } => SecondaryIndexPlan::Point {
                    index_name,
                    column_name,
                    key,
                    has_residual: true,
                },
                SecondaryIndexPlan::Range {
                    index_name,
                    column_name,
                    lower,
                    upper,
                    desc,
                    ..
                } => SecondaryIndexPlan::Range {
                    index_name,
                    column_name,
                    lower,
                    upper,
                    desc,
                    has_residual: true,
                },
            };
            extract_secondary_index_plan(db, table_name, left)
                .or_else(|| extract_secondary_index_plan(db, table_name, right))
                .map(mark_residual)
        }
        _ => None,
    }
}

fn extract_equi_join_pair(pred: &BoundPredicate, left_width: usize) -> Option<(usize, usize)> {
    match pred {
        BoundPredicate::CompareColumns {
            left_idx,
            op: CompareOp::Eq,
            right_idx,
        } => {
            if *left_idx < left_width && *right_idx >= left_width {
                Some((*left_idx, *right_idx - left_width))
            } else if *right_idx < left_width && *left_idx >= left_width {
                Some((*right_idx, *left_idx - left_width))
            } else {
                None
            }
        }
        BoundPredicate::And(l, r) => {
            extract_equi_join_pair(l, left_width).or_else(|| extract_equi_join_pair(r, left_width))
        }
        _ => None,
    }
}

fn default_agg_name(func: AggregateFunc, arg: Option<&ColumnRef>, distinct: bool) -> String {
    let fname = func.as_sql().to_ascii_lowercase();
    match arg {
        None => format!("{fname}_all"),
        Some(c) => {
            if distinct {
                format!("{fname}_distinct_{}", c.column)
            } else {
                format!("{fname}_{}", c.column)
            }
        }
    }
}

fn bind_aggregate(
    scope: &ScopedSchema,
    func: AggregateFunc,
    arg: &Option<ColumnRef>,
    clause: &str,
) -> Result<(Option<usize>, DataType), DbError> {
    match (func, arg) {
        (AggregateFunc::Count, None) => Ok((None, DataType::Integer)),
        (AggregateFunc::Count, Some(col_ref)) => {
            let idx = scope.resolve(col_ref, clause)?;
            Ok((Some(idx), DataType::Integer))
        }
        (AggregateFunc::Sum, Some(col_ref)) => {
            let idx = scope.resolve(col_ref, clause)?;
            let dt = scope.columns[idx].column.data_type;
            if dt != DataType::Integer {
                return Err(DbError::new(
                    ErrorKind::TypeMismatch,
                    format!(
                        "SUM requires an INTEGER column, got {} for '{}'",
                        dt,
                        col_ref.to_sql()
                    ),
                ));
            }
            Ok((Some(idx), DataType::Integer))
        }
        (AggregateFunc::Avg, Some(col_ref)) => {
            let idx = scope.resolve(col_ref, clause)?;
            let dt = scope.columns[idx].column.data_type;
            if dt != DataType::Integer {
                return Err(DbError::new(
                    ErrorKind::TypeMismatch,
                    format!(
                        "AVG requires an INTEGER column, got {} for '{}'",
                        dt,
                        col_ref.to_sql()
                    ),
                ));
            }
            Ok((Some(idx), DataType::Text))
        }
        (AggregateFunc::Min | AggregateFunc::Max, Some(col_ref)) => {
            let idx = scope.resolve(col_ref, clause)?;
            let dt = scope.columns[idx].column.data_type;
            Ok((Some(idx), dt))
        }
        (_, None) => Err(DbError::new(
            ErrorKind::ParseError,
            format!("{} requires a column argument", func.as_sql()),
        )),
    }
}

fn bind_having(
    scope: &ScopedSchema,
    group_by: &[usize],
    pred: &HavingPredicate,
) -> Result<BoundHaving, DbError> {
    match pred {
        HavingPredicate::IsNull { expr, negated } => {
            let bound = bind_having_expr(scope, group_by, expr)?;
            Ok(BoundHaving::IsNull {
                expr: bound,
                negated: *negated,
            })
        }
        HavingPredicate::Compare { left, op, literal } => {
            let bound_left = bind_having_expr(scope, group_by, left)?;
            let dt = match &bound_left {
                BoundHavingExpr::GroupCol { data_type, .. }
                | BoundHavingExpr::Aggregate { data_type, .. } => *data_type,
            };
            let val = literal.to_value();
            if dt == DataType::Boolean && op.is_ordering() {
                return Err(DbError::new(
                    ErrorKind::TypeMismatch,
                    format!(
                        "Ordered comparison '{}' is not supported for BOOLEAN in HAVING",
                        op.as_str()
                    ),
                ));
            }
            if let Some(vt) = val.data_type()
                && vt != dt
            {
                return Err(DbError::new(
                    ErrorKind::TypeMismatch,
                    format!(
                        "Type mismatch in HAVING clause: expression is {dt}, cannot compare with {vt}"
                    ),
                ));
            }
            Ok(BoundHaving::Compare {
                left: bound_left,
                op: *op,
                value: val,
            })
        }
        HavingPredicate::And { left, right } => Ok(BoundHaving::And(
            Box::new(bind_having(scope, group_by, left)?),
            Box::new(bind_having(scope, group_by, right)?),
        )),
        HavingPredicate::Or { left, right } => Ok(BoundHaving::Or(
            Box::new(bind_having(scope, group_by, left)?),
            Box::new(bind_having(scope, group_by, right)?),
        )),
        HavingPredicate::Not { expr } => Ok(BoundHaving::Not(Box::new(bind_having(
            scope, group_by, expr,
        )?))),
    }
}

fn bind_having_expr(
    scope: &ScopedSchema,
    group_by: &[usize],
    expr: &HavingExpr,
) -> Result<BoundHavingExpr, DbError> {
    match expr {
        HavingExpr::Column(col_ref) => {
            let idx = scope.resolve(col_ref, "HAVING clause")?;
            if !group_by.contains(&idx) {
                return Err(DbError::new(
                    ErrorKind::InvalidSchema,
                    format!(
                        "Column '{}' in HAVING must appear in GROUP BY or be inside an aggregate",
                        col_ref.to_sql()
                    ),
                ));
            }
            Ok(BoundHavingExpr::GroupCol {
                col_idx: idx,
                data_type: scope.columns[idx].column.data_type,
            })
        }
        HavingExpr::Aggregate {
            func,
            arg,
            distinct,
        } => {
            let (arg_idx, data_type) = bind_aggregate(scope, *func, arg, "HAVING clause")?;
            Ok(BoundHavingExpr::Aggregate {
                func: *func,
                arg_idx,
                distinct: *distinct,
                data_type,
            })
        }
    }
}

fn plan_select(db: &Database, stmt: &SelectStmt) -> Result<SelectPlan, DbError> {
    let base_table = db.get_table(&stmt.table_name).ok_or_else(|| {
        DbError::new(
            ErrorKind::TableNotFound,
            format!("Table '{}' does not exist", stmt.table_name),
        )
    })?;

    let mut scope = ScopedSchema::single(&base_table.schema, stmt.table_alias.as_deref());
    let mut used_qualifiers: HashSet<String> = HashSet::new();
    used_qualifiers.insert(
        stmt.table_alias
            .clone()
            .unwrap_or_else(|| base_table.schema.name.clone()),
    );

    let mut bound_joins = Vec::with_capacity(stmt.joins.len());
    for jc in &stmt.joins {
        let right_table = db.get_table(&jc.table_name).ok_or_else(|| {
            DbError::new(
                ErrorKind::TableNotFound,
                format!("Joined table '{}' does not exist", jc.table_name),
            )
        })?;
        let qualifier = jc
            .alias
            .clone()
            .unwrap_or_else(|| right_table.schema.name.clone());
        if !used_qualifiers.insert(qualifier.clone()) {
            return Err(DbError::new(
                ErrorKind::InvalidSchema,
                format!(
                    "Duplicate table name or alias '{qualifier}' in FROM/JOIN; specify distinct AS aliases"
                ),
            ));
        }
        let left_width = scope.columns.len();
        scope.extend_table(&right_table.schema, jc.alias.as_deref());
        let bound_on = validate_predicate_scoped(&scope, &jc.on, "JOIN ON clause")?;
        let equi_pair = extract_equi_join_pair(&bound_on, left_width);
        bound_joins.push(BoundJoin {
            join_type: jc.join_type,
            table_name: jc.table_name.clone(),
            right_col_count: right_table.schema.columns.len(),
            on: bound_on,
            equi_pair,
        });
    }

    let where_pred = match &stmt.predicate {
        Some(p) => Some(validate_predicate_scoped(&scope, p, "WHERE clause")?),
        None => None,
    };

    // O(1) primary-key hash probe or O(log N + K) secondary B-Tree index probe on single-table queries.
    let pk_lookup = if bound_joins.is_empty()
        && let Some(pred) = &where_pred
        && base_table.has_primary_key_index()
    {
        extract_pk_point_lookup(&base_table.schema, pred)
    } else {
        None
    };

    let secondary_lookup = if bound_joins.is_empty()
        && pk_lookup.is_none()
        && let Some(pred) = &where_pred
    {
        extract_secondary_index_plan(db, &stmt.table_name, pred)
    } else {
        None
    };

    let mut group_by = Vec::with_capacity(stmt.group_by.len());
    for col_ref in &stmt.group_by {
        let idx = scope.resolve(col_ref, "GROUP BY clause")?;
        if !group_by.contains(&idx) {
            group_by.push(idx);
        }
    }

    let mut items = Vec::new();
    let mut has_agg = false;
    for expr in &stmt.items {
        match expr {
            SelectExpr::Wildcard { table } => {
                if !group_by.is_empty() {
                    return Err(DbError::new(
                        ErrorKind::InvalidSchema,
                        "Wildcard '*' cannot be combined with GROUP BY; list grouped columns and aggregates explicitly",
                    ));
                }
                let mut matched_any = false;
                for (idx, sc) in scope.columns.iter().enumerate() {
                    if let Some(qual) = table
                        && sc.qualifier != *qual
                        && sc.table_name != *qual
                    {
                        continue;
                    }
                    matched_any = true;
                    items.push(BoundSelectItem::Column {
                        col_idx: idx,
                        out_name: sc.column.name.clone(),
                        data_type: sc.column.data_type,
                    });
                }
                if !matched_any {
                    return Err(DbError::new(
                        ErrorKind::TableNotFound,
                        format!(
                            "Unknown table or alias '{}' in wildcard projection",
                            table.as_deref().unwrap_or("*")
                        ),
                    ));
                }
            }
            SelectExpr::Column { col, alias } => {
                let idx = scope.resolve(col, "SELECT projection")?;
                let out_name = alias
                    .clone()
                    .unwrap_or_else(|| scope.columns[idx].column.name.clone());
                items.push(BoundSelectItem::Column {
                    col_idx: idx,
                    out_name,
                    data_type: scope.columns[idx].column.data_type,
                });
            }
            SelectExpr::Aggregate {
                func,
                arg,
                distinct,
                alias,
            } => {
                has_agg = true;
                let (arg_idx, data_type) = bind_aggregate(&scope, *func, arg, "SELECT aggregate")?;
                let out_name = alias
                    .clone()
                    .unwrap_or_else(|| default_agg_name(*func, arg.as_ref(), *distinct));
                items.push(BoundSelectItem::Aggregate {
                    func: *func,
                    arg_idx,
                    distinct: *distinct,
                    out_name,
                    data_type,
                });
            }
        }
    }

    let is_aggregate = has_agg || !group_by.is_empty() || stmt.having.is_some();
    if is_aggregate {
        for item in &items {
            if let BoundSelectItem::Column { col_idx, .. } = item
                && !group_by.contains(col_idx)
            {
                return Err(DbError::new(
                    ErrorKind::InvalidSchema,
                    format!(
                        "Column '{}' in SELECT list must appear in GROUP BY or be used in an aggregate function",
                        scope.columns[*col_idx].column.name
                    ),
                ));
            }
        }
    }

    let having = match &stmt.having {
        Some(h) => Some(bind_having(&scope, &group_by, h)?),
        None => None,
    };

    // Resolve ORDER BY: allow matching output alias/name first (required for aggregates),
    // then fall back to scope column for non-aggregate SELECT queries.
    let mut order_by = Vec::with_capacity(stmt.order_by.len());
    for ob in &stmt.order_by {
        let out_match = if ob.column.table.is_none() {
            items.iter().position(|it| match it {
                BoundSelectItem::Column { out_name, .. }
                | BoundSelectItem::Aggregate { out_name, .. } => out_name == &ob.column.column,
            })
        } else {
            None
        };
        if let Some(out_idx) = out_match {
            order_by.push((BoundOrderTarget::OutputCol(out_idx), ob.descending));
        } else if !is_aggregate {
            let scope_idx = scope.resolve(&ob.column, "ORDER BY clause")?;
            order_by.push((BoundOrderTarget::ScopeCol(scope_idx), ob.descending));
        } else {
            // In grouped query, allow ordering by a grouped scope column if projected or in group_by.
            let scope_idx = scope.resolve(&ob.column, "ORDER BY clause")?;
            if let Some(pos) = items.iter().position(
                |it| matches!(it, BoundSelectItem::Column { col_idx, .. } if *col_idx == scope_idx),
            ) {
                order_by.push((BoundOrderTarget::OutputCol(pos), ob.descending));
            } else {
                return Err(DbError::new(
                    ErrorKind::InvalidSchema,
                    format!(
                        "ORDER BY column '{}' must be projected or aliased in an aggregate query",
                        ob.column.to_sql()
                    ),
                ));
            }
        }
    }

    Ok(SelectPlan {
        base_table: stmt.table_name.clone(),
        scope,
        joins: bound_joins,
        where_pred,
        pk_lookup,
        secondary_lookup,
        items,
        is_aggregate,
        group_by,
        having,
        distinct: stmt.distinct,
        order_by,
        limit: stmt.limit,
        offset: stmt.offset,
    })
}

fn eval_aggregate(
    func: AggregateFunc,
    arg_idx: Option<usize>,
    distinct: bool,
    group_rows: &[&Row],
) -> Result<Value, DbError> {
    match func {
        AggregateFunc::Count => match arg_idx {
            None => Ok(Value::Integer(group_rows.len() as i64)),
            Some(idx) => {
                if distinct {
                    let set: HashSet<&Value> = group_rows
                        .iter()
                        .map(|r| &r.values[idx])
                        .filter(|v| !v.is_null())
                        .collect();
                    Ok(Value::Integer(set.len() as i64))
                } else {
                    let cnt = group_rows
                        .iter()
                        .filter(|r| !r.values[idx].is_null())
                        .count();
                    Ok(Value::Integer(cnt as i64))
                }
            }
        },
        AggregateFunc::Sum => {
            let idx = arg_idx.expect("SUM validated with column");
            let mut sum: i128 = 0;
            let mut count = 0usize;
            let mut seen: HashSet<i64> = HashSet::new();
            for row in group_rows {
                if let Value::Integer(n) = row.values[idx] {
                    if distinct && !seen.insert(n) {
                        continue;
                    }
                    sum += i128::from(n);
                    count += 1;
                }
            }
            if count == 0 {
                Ok(Value::Null)
            } else {
                let narrowed = i64::try_from(sum).map_err(|_| {
                    DbError::new(
                        ErrorKind::LimitExceeded,
                        "SUM aggregate overflowed 64-bit signed integer range",
                    )
                })?;
                Ok(Value::Integer(narrowed))
            }
        }
        AggregateFunc::Avg => {
            let idx = arg_idx.expect("AVG validated with column");
            let mut sum: i128 = 0;
            let mut count: i128 = 0;
            let mut seen: HashSet<i64> = HashSet::new();
            for row in group_rows {
                if let Value::Integer(n) = row.values[idx] {
                    if distinct && !seen.insert(n) {
                        continue;
                    }
                    sum += i128::from(n);
                    count += 1;
                }
            }
            if count == 0 {
                Ok(Value::Null)
            } else {
                Ok(Value::Text(format_exact_decimal(sum, count)))
            }
        }
        AggregateFunc::Min => {
            let idx = arg_idx.expect("MIN validated with column");
            let mut best: Option<&Value> = None;
            for row in group_rows {
                let v = &row.values[idx];
                if v.is_null() {
                    continue;
                }
                best = match best {
                    None => Some(v),
                    Some(cur) => {
                        if v.compare_for_order(cur, false) == std::cmp::Ordering::Less {
                            Some(v)
                        } else {
                            Some(cur)
                        }
                    }
                };
            }
            Ok(best.cloned().unwrap_or(Value::Null))
        }
        AggregateFunc::Max => {
            let idx = arg_idx.expect("MAX validated with column");
            let mut best: Option<&Value> = None;
            for row in group_rows {
                let v = &row.values[idx];
                if v.is_null() {
                    continue;
                }
                best = match best {
                    None => Some(v),
                    Some(cur) => {
                        if v.compare_for_order(cur, false) == std::cmp::Ordering::Greater {
                            Some(v)
                        } else {
                            Some(cur)
                        }
                    }
                };
            }
            Ok(best.cloned().unwrap_or(Value::Null))
        }
    }
}

/// Formats `sum / count` deterministically with up to 4 fractional digits using pure integer math.
fn format_exact_decimal(sum: i128, count: i128) -> String {
    let neg = sum < 0;
    let abs_sum = sum.unsigned_abs();
    let abs_cnt = count.unsigned_abs();
    // Scale by 10_000 and round half away from zero.
    let scaled = (abs_sum * 10_000 + abs_cnt / 2) / abs_cnt;
    let whole = scaled / 10_000;
    let frac = scaled % 10_000;
    let sign = if neg && (whole > 0 || frac > 0) {
        "-"
    } else {
        ""
    };
    if frac == 0 {
        format!("{sign}{whole}")
    } else {
        let mut frac_str = format!("{frac:04}");
        while frac_str.ends_with('0') {
            frac_str.pop();
        }
        format!("{sign}{whole}.{frac_str}")
    }
}

fn eval_having_tri(pred: &BoundHaving, group_rows: &[&Row]) -> Result<TriBool, DbError> {
    match pred {
        BoundHaving::IsNull { expr, negated } => {
            let v = eval_having_expr(expr, group_rows)?;
            let is_null = v.is_null();
            Ok(if if *negated { !is_null } else { is_null } {
                TriBool::True
            } else {
                TriBool::False
            })
        }
        BoundHaving::Compare { left, op, value } => {
            let lv = eval_having_expr(left, group_rows)?;
            Ok(compare_values_tri(&lv, *op, value))
        }
        BoundHaving::And(l, r) => {
            Ok(eval_having_tri(l, group_rows)?.and(eval_having_tri(r, group_rows)?))
        }
        BoundHaving::Or(l, r) => {
            Ok(eval_having_tri(l, group_rows)?.or(eval_having_tri(r, group_rows)?))
        }
        BoundHaving::Not(inner) => Ok(eval_having_tri(inner, group_rows)?.negate()),
    }
}

fn eval_having_expr(expr: &BoundHavingExpr, group_rows: &[&Row]) -> Result<Value, DbError> {
    match expr {
        BoundHavingExpr::GroupCol { col_idx, .. } => Ok(group_rows
            .first()
            .map(|r| r.values[*col_idx].clone())
            .unwrap_or(Value::Null)),
        BoundHavingExpr::Aggregate {
            func,
            arg_idx,
            distinct,
            ..
        } => eval_aggregate(*func, *arg_idx, *distinct, group_rows),
    }
}

/// Executes a bound `SelectStmt` against `db` and returns rows + actual rows scanned.
pub fn execute_select_query(
    db: &Database,
    stmt: &SelectStmt,
    steps: &mut Vec<String>,
) -> Result<QueryResult, DbError> {
    let plan = plan_select(db, stmt)?;
    let base_table = db.get_table(&plan.base_table).unwrap();

    // 1. Base scan (with O(1) PK index or O(log N) secondary B-Tree index fast path) + joins + WHERE.
    let (joined_rows, rows_scanned, scan_label): (Vec<Row>, usize, String) = if plan
        .joins
        .is_empty()
    {
        if let Some((key, has_residual)) = &plan.pk_lookup {
            if let Some(row) = base_table.lookup_by_primary_key(key) {
                let matched =
                    !*has_residual || eval_predicate(row, plan.where_pred.as_ref().unwrap());
                if matched {
                    (vec![row.clone()], 1, "PrimaryKeyIndexScan".to_string())
                } else {
                    (Vec::new(), 1, "PrimaryKeyIndexScan".to_string())
                }
            } else {
                (Vec::new(), 0, "PrimaryKeyIndexScan".to_string())
            }
        } else if let Some(sec) = &plan.secondary_lookup {
            match sec {
                SecondaryIndexPlan::Point {
                    index_name,
                    key,
                    has_residual,
                    ..
                } => {
                    let candidates = base_table
                        .lookup_by_secondary_index(index_name, key)
                        .unwrap_or_default();
                    let scanned = candidates.len();
                    let found: Vec<Row> = candidates
                        .into_iter()
                        .filter(|r| {
                            !*has_residual || eval_predicate(r, plan.where_pred.as_ref().unwrap())
                        })
                        .cloned()
                        .collect();
                    (found, scanned, format!("SecondaryIndexScan({index_name})"))
                }
                SecondaryIndexPlan::Range {
                    index_name,
                    lower,
                    upper,
                    has_residual,
                    ..
                } => {
                    let candidates = base_table
                        .range_by_secondary_index(index_name, lower.clone(), upper.clone())
                        .unwrap_or_default();
                    let scanned = candidates.len();
                    let found: Vec<Row> = candidates
                        .into_iter()
                        .filter(|r| {
                            !*has_residual || eval_predicate(r, plan.where_pred.as_ref().unwrap())
                        })
                        .cloned()
                        .collect();
                    (
                        found,
                        scanned,
                        format!("SecondaryIndexRangeScan({index_name})"),
                    )
                }
            }
        } else {
            let scanned = base_table.rows.len();
            let mut found = Vec::new();
            for row in &base_table.rows {
                if plan
                    .where_pred
                    .as_ref()
                    .is_none_or(|p| eval_predicate(row, p))
                {
                    found.push(row.clone());
                }
            }
            (found, scanned, "SeqScan".to_string())
        }
    } else {
        let mut rows: Vec<Row> = base_table.rows.clone();
        let mut total_scanned = base_table.rows.len();
        let max_intermediate = MAX_RESULT_ROWS * 4;
        let mut join_probes = 0usize;

        for join in &plan.joins {
            let right_table = db.get_table(&join.table_name).unwrap();
            total_scanned = total_scanned.saturating_add(right_table.rows.len());
            let mut next_rows = Vec::new();

            if let Some((left_idx, right_local_idx)) = join.equi_pair {
                // Build hash index on right table's join key (non-null values only).
                let mut hash_map: HashMap<&Value, Vec<&Row>> =
                    HashMap::with_capacity(right_table.rows.len());
                for rrow in &right_table.rows {
                    let k = &rrow.values[right_local_idx];
                    if !k.is_null() {
                        hash_map.entry(k).or_default().push(rrow);
                    }
                }

                for lrow in &rows {
                    let lk = &lrow.values[left_idx];
                    let mut matched_any = false;
                    if !lk.is_null()
                        && let Some(candidates) = hash_map.get(lk)
                    {
                        for rrow in candidates {
                            join_probes = join_probes.saturating_add(1);
                            if join_probes > MAX_JOIN_PROBES {
                                return Err(DbError::new(
                                    ErrorKind::LimitExceeded,
                                    format!(
                                        "JOIN exceeded bounded probe budget of {MAX_JOIN_PROBES} candidate pairs"
                                    ),
                                ));
                            }
                            let mut combined =
                                Vec::with_capacity(lrow.values.len() + rrow.values.len());
                            combined.extend_from_slice(&lrow.values);
                            combined.extend_from_slice(&rrow.values);
                            let cand = Row::new(combined);
                            if eval_predicate(&cand, &join.on) {
                                matched_any = true;
                                next_rows.push(cand);
                                if next_rows.len() > max_intermediate {
                                    return Err(DbError::new(
                                        ErrorKind::LimitExceeded,
                                        format!(
                                            "JOIN intermediate output exceeded bounded limit of {max_intermediate} rows"
                                        ),
                                    ));
                                }
                            }
                        }
                    }
                    if !matched_any && join.join_type == JoinType::Left {
                        let mut combined =
                            Vec::with_capacity(lrow.values.len() + join.right_col_count);
                        combined.extend_from_slice(&lrow.values);
                        combined.resize(lrow.values.len() + join.right_col_count, Value::Null);
                        next_rows.push(Row::new(combined));
                        if next_rows.len() > max_intermediate {
                            return Err(DbError::new(
                                ErrorKind::LimitExceeded,
                                format!(
                                    "JOIN intermediate output exceeded bounded limit of {max_intermediate} rows"
                                ),
                            ));
                        }
                    }
                }
            } else {
                // Nested-loop join for non-equi ON predicates.
                for lrow in &rows {
                    let mut matched_any = false;
                    for rrow in &right_table.rows {
                        join_probes = join_probes.saturating_add(1);
                        if join_probes > MAX_JOIN_PROBES {
                            return Err(DbError::new(
                                ErrorKind::LimitExceeded,
                                format!(
                                    "JOIN exceeded bounded probe budget of {MAX_JOIN_PROBES} candidate pairs"
                                ),
                            ));
                        }
                        let mut combined =
                            Vec::with_capacity(lrow.values.len() + rrow.values.len());
                        combined.extend_from_slice(&lrow.values);
                        combined.extend_from_slice(&rrow.values);
                        let cand = Row::new(combined);
                        if eval_predicate(&cand, &join.on) {
                            matched_any = true;
                            next_rows.push(cand);
                            if next_rows.len() > max_intermediate {
                                return Err(DbError::new(
                                    ErrorKind::LimitExceeded,
                                    format!(
                                        "JOIN intermediate output exceeded bounded limit of {max_intermediate} rows"
                                    ),
                                ));
                            }
                        }
                    }
                    if !matched_any && join.join_type == JoinType::Left {
                        let mut combined =
                            Vec::with_capacity(lrow.values.len() + join.right_col_count);
                        combined.extend_from_slice(&lrow.values);
                        combined.resize(lrow.values.len() + join.right_col_count, Value::Null);
                        next_rows.push(Row::new(combined));
                        if next_rows.len() > max_intermediate {
                            return Err(DbError::new(
                                ErrorKind::LimitExceeded,
                                format!(
                                    "JOIN intermediate output exceeded bounded limit of {max_intermediate} rows"
                                ),
                            ));
                        }
                    }
                }
            }
            rows = next_rows;
        }

        if let Some(pred) = &plan.where_pred {
            rows.retain(|r| eval_predicate(r, pred));
        }
        (rows, total_scanned, "Join".to_string())
    };

    let columns: Vec<String> = plan
        .items
        .iter()
        .map(|it| match it {
            BoundSelectItem::Column { out_name, .. }
            | BoundSelectItem::Aggregate { out_name, .. } => out_name.clone(),
        })
        .collect();
    let column_types: Vec<DataType> = plan
        .items
        .iter()
        .map(|it| match it {
            BoundSelectItem::Column { data_type, .. }
            | BoundSelectItem::Aggregate { data_type, .. } => *data_type,
        })
        .collect();

    // 2. Grouping + Aggregation OR row-level projection.
    let mut out_rows: Vec<Vec<Value>> = if plan.is_aggregate {
        let mut groups: Vec<(Vec<Value>, Vec<&Row>)> = Vec::new();
        if plan.group_by.is_empty() {
            // Ungrouped aggregate always produces 1 group (even on 0 input rows -> COUNT(*) = 0).
            let refs: Vec<&Row> = joined_rows.iter().collect();
            groups.push((Vec::new(), refs));
        } else {
            let mut key_to_slot: HashMap<Vec<Value>, usize> = HashMap::new();
            for row in &joined_rows {
                let key: Vec<Value> = plan
                    .group_by
                    .iter()
                    .map(|&idx| row.values[idx].clone())
                    .collect();
                if let Some(&slot) = key_to_slot.get(&key) {
                    groups[slot].1.push(row);
                } else {
                    let slot = groups.len();
                    key_to_slot.insert(key.clone(), slot);
                    groups.push((key, vec![row]));
                }
            }
        }

        let mut projected = Vec::with_capacity(groups.len());
        for (_key, group_rows) in groups {
            if let Some(having) = &plan.having
                && eval_having_tri(having, &group_rows)? != TriBool::True
            {
                continue;
            }
            let mut out_row = Vec::with_capacity(plan.items.len());
            for item in &plan.items {
                match item {
                    BoundSelectItem::Column { col_idx, .. } => {
                        out_row.push(
                            group_rows
                                .first()
                                .map(|r| r.values[*col_idx].clone())
                                .unwrap_or(Value::Null),
                        );
                    }
                    BoundSelectItem::Aggregate {
                        func,
                        arg_idx,
                        distinct,
                        ..
                    } => {
                        out_row.push(eval_aggregate(*func, *arg_idx, *distinct, &group_rows)?);
                    }
                }
            }
            projected.push(out_row);
        }

        if plan.distinct {
            dedup_preserve_order(&mut projected);
        }

        if !plan.order_by.is_empty() && projected.len() > 1 {
            projected.sort_by(|a, b| {
                for &(ref target, desc) in &plan.order_by {
                    let BoundOrderTarget::OutputCol(idx) = *target else {
                        continue;
                    };
                    let ord = a[idx].compare_for_order(&b[idx], desc);
                    if ord != std::cmp::Ordering::Equal {
                        return ord;
                    }
                }
                std::cmp::Ordering::Equal
            });
        }
        projected
    } else {
        // Non-aggregate: sort on full rows (so ORDER BY can reference unprojected columns),
        // then project and optionally DISTINCT.
        let mut pairs: Vec<(Vec<Value>, &Row)> = joined_rows
            .iter()
            .map(|row| {
                let proj: Vec<Value> = plan
                    .items
                    .iter()
                    .map(|it| match it {
                        BoundSelectItem::Column { col_idx, .. } => row.values[*col_idx].clone(),
                        BoundSelectItem::Aggregate { .. } => unreachable!(),
                    })
                    .collect();
                (proj, row)
            })
            .collect();

        if !plan.order_by.is_empty() && pairs.len() > 1 {
            pairs.sort_by(|(pa, ra), (pb, rb)| {
                for &(ref target, desc) in &plan.order_by {
                    let (va, vb) = match *target {
                        BoundOrderTarget::OutputCol(idx) => (&pa[idx], &pb[idx]),
                        BoundOrderTarget::ScopeCol(idx) => (&ra.values[idx], &rb.values[idx]),
                    };
                    let ord = va.compare_for_order(vb, desc);
                    if ord != std::cmp::Ordering::Equal {
                        return ord;
                    }
                }
                std::cmp::Ordering::Equal
            });
        }

        let mut projected: Vec<Vec<Value>> = pairs.into_iter().map(|(p, _)| p).collect();
        if plan.distinct {
            dedup_preserve_order(&mut projected);
        }
        projected
    };

    let offset = plan.offset.unwrap_or(0);
    if offset > 0 {
        if offset >= out_rows.len() {
            out_rows.clear();
        } else {
            out_rows.drain(..offset);
        }
    }
    if let Some(lim) = plan.limit {
        out_rows.truncate(lim);
    }

    if out_rows.len() > MAX_RESULT_ROWS {
        return Err(DbError::new(
            ErrorKind::LimitExceeded,
            format!("SELECT result exceeds maximum limit of {MAX_RESULT_ROWS} rows"),
        ));
    }

    if scan_label == "PrimaryKeyIndexScan" {
        steps.push(format!(
            "PrimaryKeyIndexScan on '{}' probed {rows_scanned} row(s) in O(1) (total {} row(s)) and projected {} row(s) (read-only; no disk write)",
            plan.base_table,
            base_table.rows.len(),
            out_rows.len()
        ));
    } else if scan_label.starts_with("SecondaryIndex") {
        steps.push(format!(
            "{scan_label} on '{}' probed {rows_scanned} row(s) via B-Tree index (total {} row(s)) and projected {} row(s) (read-only; no disk write)",
            plan.base_table,
            base_table.rows.len(),
            out_rows.len()
        ));
    } else if !plan.joins.is_empty() {
        steps.push(format!(
            "Joined {} table(s) scanning {rows_scanned} total row(s) and projected {} row(s) (read-only; no disk write)",
            plan.joins.len() + 1,
            out_rows.len()
        ));
    } else {
        steps.push(format!(
            "SeqScan examined {rows_scanned} row(s) in '{}' and projected {} row(s) (read-only; no disk write)",
            plan.base_table,
            out_rows.len()
        ));
    }

    Ok(QueryResult::Select {
        table: plan.base_table,
        columns,
        column_types,
        rows: out_rows,
        rows_scanned,
    })
}

fn dedup_preserve_order(rows: &mut Vec<Vec<Value>>) {
    let mut seen: HashSet<Vec<Value>> = HashSet::with_capacity(rows.len());
    rows.retain(|r| seen.insert(r.clone()));
}

/// Generates actual physical `EXPLAIN` rows for a `SelectStmt`.
pub fn explain_select_plan(
    db: &Database,
    stmt: &SelectStmt,
    push_step: &mut dyn FnMut(&str, String),
) -> Result<String, DbError> {
    let plan = plan_select(db, stmt)?;
    let base_table = db.get_table(&plan.base_table).unwrap();

    if let Some((key, has_residual)) = &plan.pk_lookup {
        let pk_col =
            &base_table.schema.columns[base_table.schema.primary_key_index().unwrap_or(0)].name;
        push_step(
            "PrimaryKeyIndexScan",
            format!(
                "table='{}', index='in-memory PK hash ({})', key={}",
                plan.base_table, pk_col, key
            ),
        );
        if *has_residual {
            push_step(
                "ResidualFilter",
                "evaluate remaining compound WHERE predicate on matched row".to_string(),
            );
        }
    } else if let Some(sec) = &plan.secondary_lookup {
        match sec {
            SecondaryIndexPlan::Point {
                index_name,
                column_name,
                key,
                has_residual,
            } => {
                push_step(
                    "SecondaryIndexScan",
                    format!(
                        "table='{}', index='{index_name}' ({column_name}), key={key}",
                        plan.base_table
                    ),
                );
                if *has_residual {
                    push_step(
                        "ResidualFilter",
                        "evaluate remaining compound WHERE predicate on index matches".to_string(),
                    );
                }
            }
            SecondaryIndexPlan::Range {
                index_name,
                column_name,
                desc,
                has_residual,
                ..
            } => {
                push_step(
                    "SecondaryIndexRangeScan",
                    format!(
                        "table='{}', index='{index_name}' ({column_name}), range=({desc})",
                        plan.base_table
                    ),
                );
                if *has_residual {
                    push_step(
                        "ResidualFilter",
                        "evaluate remaining compound WHERE predicate on index range".to_string(),
                    );
                }
            }
        }
    } else {
        push_step(
            "SeqScan",
            format!(
                "table='{}', rows={} ({})",
                plan.base_table,
                base_table.rows.len(),
                if plan.where_pred.is_some() {
                    "linear scan"
                } else {
                    "unfiltered full scan"
                }
            ),
        );
    }

    for join in &plan.joins {
        let rt = db.get_table(&join.table_name).unwrap();
        let op = match (join.join_type, join.equi_pair.is_some()) {
            (JoinType::Inner, true) => "HashInnerJoin",
            (JoinType::Inner, false) => "NestedLoopInnerJoin",
            (JoinType::Left, true) => "HashLeftOuterJoin",
            (JoinType::Left, false) => "NestedLoopLeftOuterJoin",
        };
        push_step(
            op,
            format!(
                "join='{}', right_rows={}, strategy={}",
                join.table_name,
                rt.rows.len(),
                if join.equi_pair.is_some() {
                    "equi-hash"
                } else {
                    "nested-loop"
                }
            ),
        );
    }

    if plan.where_pred.is_some() && plan.pk_lookup.is_none() && plan.secondary_lookup.is_none() {
        push_step(
            "Filter",
            "evaluate bound WHERE predicate with SQL three-valued NULL logic".to_string(),
        );
    }

    if plan.is_aggregate {
        let group_cols: Vec<&str> = plan
            .group_by
            .iter()
            .map(|&i| plan.scope.columns[i].column.name.as_str())
            .collect();
        push_step(
            "GroupAggregate",
            if group_cols.is_empty() {
                "ungrouped full-table aggregation".to_string()
            } else {
                format!("GROUP BY [{}]", group_cols.join(", "))
            },
        );
        if plan.having.is_some() {
            push_step(
                "HavingFilter",
                "evaluate HAVING predicate per group".to_string(),
            );
        }
    }

    if plan.distinct {
        push_step(
            "Distinct",
            "hash deduplication preserving order".to_string(),
        );
    }

    if !plan.order_by.is_empty() {
        let desc: Vec<String> = plan
            .order_by
            .iter()
            .map(|(target, d)| {
                let name = match *target {
                    BoundOrderTarget::OutputCol(i) => match &plan.items[i] {
                        BoundSelectItem::Column { out_name, .. }
                        | BoundSelectItem::Aggregate { out_name, .. } => out_name.as_str(),
                    },
                    BoundOrderTarget::ScopeCol(i) => plan.scope.columns[i].column.name.as_str(),
                };
                format!("{name} {}", if *d { "DESC" } else { "ASC" })
            })
            .collect();
        push_step(
            "Sort",
            format!("ORDER BY {} (stable, NULLS LAST)", desc.join(", ")),
        );
    }

    if plan.limit.is_some() || plan.offset.is_some() {
        push_step(
            "LimitOffset",
            format!(
                "limit={}, offset={}",
                plan.limit
                    .map(|n| n.to_string())
                    .unwrap_or_else(|| "none".to_string()),
                plan.offset.unwrap_or(0)
            ),
        );
    }

    let proj_names: Vec<&str> = plan
        .items
        .iter()
        .map(|it| match it {
            BoundSelectItem::Column { out_name, .. }
            | BoundSelectItem::Aggregate { out_name, .. } => out_name.as_str(),
        })
        .collect();
    push_step("Project", format!("columns=[{}]", proj_names.join(", ")));

    Ok(plan.base_table)
}
