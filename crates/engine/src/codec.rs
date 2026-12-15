use crate::ast::{ForeignKeySpec, Literal, OnDeleteAction};
use crate::catalog::{Column, Database, IndexDef, Row, Table, TableSchema};
use crate::error::{DbError, ErrorKind};
use crate::types::{
    DataType, MAX_COLUMNS_PER_TABLE, MAX_IDENTIFIER_BYTES, MAX_INDEXES, MAX_KV_ENTRIES,
    MAX_ROWS_PER_TABLE, MAX_SNAPSHOT_BYTES, MAX_SQL_BYTES, MAX_TABLES, MAX_TEXT_BYTES, Value,
    canonicalize_identifier,
};
use serde::{Deserialize, Serialize};

/// 8-byte ASCII magic header identifying a RustDB binary snapshot file.
pub const SNAPSHOT_MAGIC: [u8; 8] = *b"RUSTDB01";
/// Base binary format version (preserved byte-for-byte for v1 schemas).
pub const SNAPSHOT_VERSION: u16 = 1;
/// Extended binary format version supporting UNIQUE, DEFAULT, CHECK, FK, indexes, KV, and CRC32.
pub const SNAPSHOT_VERSION_V2: u16 = 2;
/// Reserved header flags (must be 0 in format v1).
pub const SNAPSHOT_FLAGS_NONE: u16 = 0;
/// Format v2 flag bit 0: trailing 4-byte little-endian IEEE CRC32 over header + payload.
pub const SNAPSHOT_FLAG_CRC32: u16 = 0x0001;
/// Fixed header size: 8 (magic) + 2 (version) + 2 (flags) + 8 (payload_len).
pub const SNAPSHOT_HEADER_LEN: usize = 20;

const TYPE_TAG_INTEGER: u8 = 1;
const TYPE_TAG_TEXT: u8 = 2;
const TYPE_TAG_BOOLEAN: u8 = 3;

const CONSTRAINT_NULLABLE_BIT: u8 = 0b0000_0001;
const CONSTRAINT_PRIMARY_KEY_BIT: u8 = 0b0000_0010;
const CONSTRAINT_VALID_MASK: u8 = CONSTRAINT_NULLABLE_BIT | CONSTRAINT_PRIMARY_KEY_BIT;

const V2_COL_UNIQUE_BIT: u8 = 0b0000_0100;
const V2_COL_DEFAULT_BIT: u8 = 0b0000_1000;
const V2_COL_CHECK_BIT: u8 = 0b0001_0000;
const V2_COL_FK_BIT: u8 = 0b0010_0000;
const V2_CONSTRAINT_VALID_MASK: u8 = CONSTRAINT_VALID_MASK
    | V2_COL_UNIQUE_BIT
    | V2_COL_DEFAULT_BIT
    | V2_COL_CHECK_BIT
    | V2_COL_FK_BIT;

const ON_DELETE_RESTRICT_TAG: u8 = 0;
const ON_DELETE_CASCADE_TAG: u8 = 1;

const VALUE_TAG_NULL: u8 = 0;
const VALUE_TAG_INTEGER: u8 = 1;
const VALUE_TAG_TEXT: u8 = 2;
const VALUE_TAG_BOOLEAN: u8 = 3;

/// Deterministic pure-Rust IEEE 802.3 CRC32 (no external crate required; identical on native + wasm32).
fn crc32_ieee(bytes: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &byte in bytes {
        crc ^= u32::from(byte);
        for _ in 0..8 {
            let mask = (crc & 1).wrapping_neg();
            crc = (crc >> 1) ^ (0xEDB8_8320u32 & mask);
        }
    }
    !crc
}

/// Summary of binary header and table layout for CLI `inspect` and GUI Inspector.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SnapshotInspection {
    pub magic: String,
    pub version: u16,
    pub flags: u16,
    pub total_bytes: usize,
    pub payload_len: u64,
    pub table_count: usize,
    pub tables: Vec<TableBinarySummary>,
    pub header_hex: String,
    pub sample_hex: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TableBinarySummary {
    pub name: String,
    pub column_count: usize,
    pub row_count: usize,
}

/// Encodes a validated `Database` into the deterministic little-endian `RUSTDB01` format.
/// Preserves exact byte-for-byte v1 output when only v1 schema features are used;
/// automatically upgrades to checksummed v2 when extended constraints/indexes/KV are present.
pub fn encode_snapshot(db: &Database) -> Result<Vec<u8>, DbError> {
    db.validate_all()?;
    let is_v2 = db.has_v2_features();

    let mut payload = Vec::new();
    let table_count = u32::try_from(db.table_count())
        .map_err(|_| DbError::new(ErrorKind::LimitExceeded, "Table count exceeds u32 encoding"))?;
    payload.extend_from_slice(&table_count.to_le_bytes());

    for table in db.tables() {
        write_str(&mut payload, &table.schema.name)?;

        let col_count = u32::try_from(table.schema.columns.len()).map_err(|_| {
            DbError::new(
                ErrorKind::LimitExceeded,
                "Column count exceeds u32 encoding",
            )
        })?;
        payload.extend_from_slice(&col_count.to_le_bytes());

        for col in &table.schema.columns {
            write_str(&mut payload, &col.name)?;
            let type_tag = match col.data_type {
                DataType::Integer => TYPE_TAG_INTEGER,
                DataType::Text => TYPE_TAG_TEXT,
                DataType::Boolean => TYPE_TAG_BOOLEAN,
            };
            payload.push(type_tag);

            let mut constraint_bits = 0u8;
            if col.nullable && !col.primary_key {
                constraint_bits |= CONSTRAINT_NULLABLE_BIT;
            }
            if col.primary_key {
                constraint_bits |= CONSTRAINT_PRIMARY_KEY_BIT;
            }
            if is_v2 {
                if col.unique && !col.primary_key {
                    constraint_bits |= V2_COL_UNIQUE_BIT;
                }
                if col.default_value.is_some() {
                    constraint_bits |= V2_COL_DEFAULT_BIT;
                }
                if col.check_sql.is_some() {
                    constraint_bits |= V2_COL_CHECK_BIT;
                }
                if col.foreign_key.is_some() {
                    constraint_bits |= V2_COL_FK_BIT;
                }
            }
            payload.push(constraint_bits);

            if is_v2 {
                if let Some(default_lit) = &col.default_value {
                    encode_value(&mut payload, &default_lit.to_value())?;
                }
                if let Some(check_sql) = &col.check_sql {
                    write_str(&mut payload, check_sql)?;
                }
                if let Some(fk) = &col.foreign_key {
                    write_str(&mut payload, &fk.ref_table)?;
                    write_str(&mut payload, &fk.ref_column)?;
                    payload.push(match fk.on_delete {
                        OnDeleteAction::Restrict => ON_DELETE_RESTRICT_TAG,
                        OnDeleteAction::Cascade => ON_DELETE_CASCADE_TAG,
                    });
                }
            }
        }

        let row_count = u32::try_from(table.rows.len()).map_err(|_| {
            DbError::new(ErrorKind::LimitExceeded, "Row count exceeds u32 encoding")
        })?;
        payload.extend_from_slice(&row_count.to_le_bytes());

        let mut row_buf = Vec::new();
        for row in &table.rows {
            row_buf.clear();
            for val in &row.values {
                encode_value(&mut row_buf, val)?;
            }

            let record_len = u32::try_from(row_buf.len()).map_err(|_| {
                DbError::new(
                    ErrorKind::LimitExceeded,
                    "Encoded row exceeds u32 record length",
                )
            })?;
            payload.extend_from_slice(&record_len.to_le_bytes());
            payload.extend_from_slice(&row_buf);

            if SNAPSHOT_HEADER_LEN.saturating_add(payload.len()) > MAX_SNAPSHOT_BYTES {
                return Err(DbError::new(
                    ErrorKind::LimitExceeded,
                    format!("Encoded snapshot exceeds maximum size of {MAX_SNAPSHOT_BYTES} bytes"),
                ));
            }
        }
    }

    if is_v2 {
        let index_count = u32::try_from(db.index_count()).map_err(|_| {
            DbError::new(ErrorKind::LimitExceeded, "Index count exceeds u32 encoding")
        })?;
        payload.extend_from_slice(&index_count.to_le_bytes());
        for idx in db.indexes() {
            write_str(&mut payload, &idx.name)?;
            write_str(&mut payload, &idx.table_name)?;
            write_str(&mut payload, &idx.column_name)?;
            payload.push(u8::from(idx.unique));
        }

        let kv_count = u32::try_from(db.kv_len())
            .map_err(|_| DbError::new(ErrorKind::LimitExceeded, "KV count exceeds u32 encoding"))?;
        payload.extend_from_slice(&kv_count.to_le_bytes());
        for (k, entry) in db.kv_entries() {
            write_str(&mut payload, k)?;
            write_str(&mut payload, &entry.value)?;
            payload.extend_from_slice(&entry.expires_at_ms.to_le_bytes());
        }
    }

    let crc_len = if is_v2 { 4usize } else { 0usize };
    let total_len = SNAPSHOT_HEADER_LEN
        .checked_add(payload.len())
        .and_then(|n| n.checked_add(crc_len))
        .ok_or_else(|| DbError::new(ErrorKind::LimitExceeded, "Snapshot length overflow"))?;
    if total_len > MAX_SNAPSHOT_BYTES {
        return Err(DbError::new(
            ErrorKind::LimitExceeded,
            format!("Encoded snapshot exceeds maximum size of {MAX_SNAPSHOT_BYTES} bytes"),
        ));
    }

    let payload_len = u64::try_from(payload.len() + crc_len).map_err(|_| {
        DbError::new(
            ErrorKind::LimitExceeded,
            "Payload length exceeds u64 encoding",
        )
    })?;

    let version = if is_v2 {
        SNAPSHOT_VERSION_V2
    } else {
        SNAPSHOT_VERSION
    };
    let flags = if is_v2 {
        SNAPSHOT_FLAG_CRC32
    } else {
        SNAPSHOT_FLAGS_NONE
    };

    let mut out = Vec::with_capacity(total_len);
    out.extend_from_slice(&SNAPSHOT_MAGIC);
    out.extend_from_slice(&version.to_le_bytes());
    out.extend_from_slice(&flags.to_le_bytes());
    out.extend_from_slice(&payload_len.to_le_bytes());
    out.extend_from_slice(&payload);
    if is_v2 {
        let crc = crc32_ieee(&out);
        out.extend_from_slice(&crc.to_le_bytes());
    }
    Ok(out)
}

fn encode_value(out: &mut Vec<u8>, val: &Value) -> Result<(), DbError> {
    match val {
        Value::Null => out.push(VALUE_TAG_NULL),
        Value::Integer(n) => {
            out.push(VALUE_TAG_INTEGER);
            out.extend_from_slice(&n.to_le_bytes());
        }
        Value::Text(s) => {
            out.push(VALUE_TAG_TEXT);
            write_str(out, s)?;
        }
        Value::Boolean(b) => {
            out.push(VALUE_TAG_BOOLEAN);
            out.push(u8::from(*b));
        }
    }
    Ok(())
}

/// Decodes and strictly validates a `RUSTDB01` v1 or v2 binary snapshot without unsafe allocation.
pub fn decode_snapshot(bytes: &[u8]) -> Result<Database, DbError> {
    if bytes.len() > MAX_SNAPSHOT_BYTES {
        return Err(DbError::new(
            ErrorKind::LimitExceeded,
            format!(
                "Snapshot size ({} bytes) exceeds maximum limit of {MAX_SNAPSHOT_BYTES} bytes",
                bytes.len()
            ),
        ));
    }
    if bytes.len() < SNAPSHOT_HEADER_LEN {
        return Err(DbError::new(
            ErrorKind::StorageCorrupt,
            format!(
                "Truncated snapshot header: expected at least {SNAPSHOT_HEADER_LEN} bytes, got {}",
                bytes.len()
            ),
        ));
    }

    let mut reader = ByteReader::new(bytes);
    let magic = reader.read_exact(8, "magic header")?;
    if magic != SNAPSHOT_MAGIC {
        return Err(DbError::new(
            ErrorKind::StorageCorrupt,
            "Invalid snapshot magic header; file is not a RustDB database",
        ));
    }

    let version = reader.read_u16("format version")?;
    if version != SNAPSHOT_VERSION && version != SNAPSHOT_VERSION_V2 {
        return Err(DbError::new(
            ErrorKind::StorageCorrupt,
            format!(
                "Unsupported snapshot format version {version}; expected {SNAPSHOT_VERSION} or {SNAPSHOT_VERSION_V2}"
            ),
        ));
    }

    let flags = reader.read_u16("header flags")?;
    let expected_flags = if version == SNAPSHOT_VERSION_V2 {
        SNAPSHOT_FLAG_CRC32
    } else {
        SNAPSHOT_FLAGS_NONE
    };
    if flags != expected_flags {
        return Err(DbError::new(
            ErrorKind::StorageCorrupt,
            format!(
                "Unsupported snapshot flags 0x{flags:04x} for format v{version}; expected 0x{expected_flags:04x}"
            ),
        ));
    }

    let declared_payload_len = reader.read_u64("payload length")?;
    let max_payload = (MAX_SNAPSHOT_BYTES - SNAPSHOT_HEADER_LEN) as u64;
    if declared_payload_len > max_payload {
        return Err(DbError::new(
            ErrorKind::StorageCorrupt,
            format!(
                "Declared payload length ({declared_payload_len} bytes) exceeds maximum allowed payload"
            ),
        ));
    }

    let actual_remaining = reader.remaining() as u64;
    if declared_payload_len != actual_remaining {
        return Err(DbError::new(
            ErrorKind::StorageCorrupt,
            format!(
                "Snapshot payload length mismatch: header declares {declared_payload_len} bytes, actual remaining bytes are {actual_remaining}"
            ),
        ));
    }

    let is_v2 = version == SNAPSHOT_VERSION_V2;
    let body_slice = if is_v2 {
        if bytes.len() < SNAPSHOT_HEADER_LEN + 4 {
            return Err(DbError::new(
                ErrorKind::StorageCorrupt,
                "Truncated v2 snapshot: missing CRC32 trailer",
            ));
        }
        let body_end = bytes.len() - 4;
        let expected_crc = u32::from_le_bytes(bytes[body_end..].try_into().expect("4 CRC bytes"));
        let actual_crc = crc32_ieee(&bytes[..body_end]);
        if expected_crc != actual_crc {
            return Err(DbError::new(
                ErrorKind::StorageCorrupt,
                format!(
                    "Snapshot CRC32 checksum mismatch (expected 0x{expected_crc:08x}, computed 0x{actual_crc:08x})"
                ),
            ));
        }
        &bytes[SNAPSHOT_HEADER_LEN..body_end]
    } else {
        &bytes[SNAPSHOT_HEADER_LEN..]
    };

    let mut body = ByteReader::new(body_slice);
    let table_count = body.read_u32("table count")? as usize;
    if table_count > MAX_TABLES {
        return Err(DbError::new(
            ErrorKind::StorageCorrupt,
            format!("Table count ({table_count}) exceeds limit of {MAX_TABLES}"),
        ));
    }

    let mut db = Database::new();

    for _ in 0..table_count {
        let raw_table_name = body.read_string(MAX_IDENTIFIER_BYTES, "table name")?;
        let table_name = canonicalize_identifier(&raw_table_name).map_err(|err| {
            DbError::new(
                ErrorKind::StorageCorrupt,
                format!("Invalid table name in snapshot: {}", err.message),
            )
        })?;
        if table_name != raw_table_name {
            return Err(DbError::new(
                ErrorKind::StorageCorrupt,
                format!("Non-canonical table name '{raw_table_name}' in snapshot"),
            ));
        }

        let col_count = body.read_u32("column count")? as usize;
        if col_count == 0 || col_count > MAX_COLUMNS_PER_TABLE {
            return Err(DbError::new(
                ErrorKind::StorageCorrupt,
                format!(
                    "Invalid column count ({col_count}) for table '{table_name}'; must be 1..={MAX_COLUMNS_PER_TABLE}"
                ),
            ));
        }

        let mut columns = Vec::with_capacity(col_count.min(body.remaining()));
        let valid_mask = if is_v2 {
            V2_CONSTRAINT_VALID_MASK
        } else {
            CONSTRAINT_VALID_MASK
        };
        for _ in 0..col_count {
            let raw_col_name = body.read_string(MAX_IDENTIFIER_BYTES, "column name")?;
            let col_name = canonicalize_identifier(&raw_col_name).map_err(|err| {
                DbError::new(
                    ErrorKind::StorageCorrupt,
                    format!("Invalid column name in snapshot: {}", err.message),
                )
            })?;
            if col_name != raw_col_name {
                return Err(DbError::new(
                    ErrorKind::StorageCorrupt,
                    format!("Non-canonical column name '{raw_col_name}' in snapshot"),
                ));
            }

            let type_tag = body.read_u8("column type tag")?;
            let data_type = match type_tag {
                TYPE_TAG_INTEGER => DataType::Integer,
                TYPE_TAG_TEXT => DataType::Text,
                TYPE_TAG_BOOLEAN => DataType::Boolean,
                other => {
                    return Err(DbError::new(
                        ErrorKind::StorageCorrupt,
                        format!("Unknown column type tag {other} for '{table_name}.{col_name}'"),
                    ));
                }
            };

            let constraint_bits = body.read_u8("column constraint bits")?;
            if (constraint_bits & !valid_mask) != 0 {
                return Err(DbError::new(
                    ErrorKind::StorageCorrupt,
                    format!(
                        "Unknown constraint bits 0x{constraint_bits:02x} for '{table_name}.{col_name}'"
                    ),
                ));
            }
            let nullable = (constraint_bits & CONSTRAINT_NULLABLE_BIT) != 0;
            let primary_key = (constraint_bits & CONSTRAINT_PRIMARY_KEY_BIT) != 0;
            if primary_key && nullable {
                return Err(DbError::new(
                    ErrorKind::StorageCorrupt,
                    format!("Primary key column '{table_name}.{col_name}' marked nullable"),
                ));
            }

            let unique = is_v2 && (constraint_bits & V2_COL_UNIQUE_BIT) != 0;
            let default_value = if is_v2 && (constraint_bits & V2_COL_DEFAULT_BIT) != 0 {
                Some(Literal::from_value(&read_value(
                    &mut body,
                    &table_name,
                    0,
                    0,
                )?))
            } else {
                None
            };
            let check_sql = if is_v2 && (constraint_bits & V2_COL_CHECK_BIT) != 0 {
                Some(body.read_string(MAX_SQL_BYTES, "column check constraint")?)
            } else {
                None
            };
            let foreign_key = if is_v2 && (constraint_bits & V2_COL_FK_BIT) != 0 {
                let raw_ref_table = body.read_string(MAX_IDENTIFIER_BYTES, "FK ref table")?;
                let ref_table = canonicalize_identifier(&raw_ref_table).map_err(|err| {
                    DbError::new(
                        ErrorKind::StorageCorrupt,
                        format!("Invalid FK ref table in snapshot: {}", err.message),
                    )
                })?;
                if ref_table != raw_ref_table {
                    return Err(DbError::new(
                        ErrorKind::StorageCorrupt,
                        format!("Non-canonical FK ref table '{raw_ref_table}' in snapshot"),
                    ));
                }
                let raw_ref_col = body.read_string(MAX_IDENTIFIER_BYTES, "FK ref column")?;
                let ref_column = canonicalize_identifier(&raw_ref_col).map_err(|err| {
                    DbError::new(
                        ErrorKind::StorageCorrupt,
                        format!("Invalid FK ref column in snapshot: {}", err.message),
                    )
                })?;
                if ref_column != raw_ref_col {
                    return Err(DbError::new(
                        ErrorKind::StorageCorrupt,
                        format!("Non-canonical FK ref column '{raw_ref_col}' in snapshot"),
                    ));
                }
                let on_delete_tag = body.read_u8("FK on_delete action")?;
                let on_delete = match on_delete_tag {
                    ON_DELETE_RESTRICT_TAG => OnDeleteAction::Restrict,
                    ON_DELETE_CASCADE_TAG => OnDeleteAction::Cascade,
                    other => {
                        return Err(DbError::new(
                            ErrorKind::StorageCorrupt,
                            format!(
                                "Unknown FK ON DELETE action tag {other} on '{table_name}.{col_name}'"
                            ),
                        ));
                    }
                };
                Some(ForeignKeySpec {
                    ref_table,
                    ref_column,
                    on_delete,
                })
            } else {
                None
            };

            columns.push(Column {
                name: col_name,
                data_type,
                nullable,
                primary_key,
                unique,
                default_value,
                check_sql,
                foreign_key,
            });
        }

        let schema = TableSchema::new(table_name.clone(), columns);
        schema.validate().map_err(|err| {
            DbError::new(
                ErrorKind::StorageCorrupt,
                format!("Invalid schema in snapshot: {}", err.message),
            )
        })?;

        let row_count = body.read_u32("row count")? as usize;
        if row_count > MAX_ROWS_PER_TABLE {
            return Err(DbError::new(
                ErrorKind::StorageCorrupt,
                format!(
                    "Row count ({row_count}) for table '{table_name}' exceeds limit of {MAX_ROWS_PER_TABLE}"
                ),
            ));
        }

        let mut rows = Vec::with_capacity(row_count.min(body.remaining() / 4));
        for row_idx in 0..row_count {
            let record_len = body.read_u32("row record length")? as usize;
            let record_bytes = body.read_exact(record_len, "row record payload")?;
            let mut row_reader = ByteReader::new(record_bytes);

            let mut values = Vec::with_capacity(col_count);
            for col_idx in 0..col_count {
                values.push(read_value(&mut row_reader, &table_name, row_idx, col_idx)?);
            }

            if row_reader.remaining() != 0 {
                return Err(DbError::new(
                    ErrorKind::StorageCorrupt,
                    format!(
                        "Row {row_idx} in table '{table_name}' has {} trailing bytes inside record",
                        row_reader.remaining()
                    ),
                ));
            }
            rows.push(Row::new(values));
        }

        let table = Table::from_parts(schema, rows);
        db.add_table(table).map_err(|err| {
            DbError::new(
                ErrorKind::StorageCorrupt,
                format!("Snapshot integrity check failed: {}", err.message),
            )
        })?;
    }

    if is_v2 {
        let index_count = body.read_u32("v2 index count")? as usize;
        if index_count > MAX_INDEXES {
            return Err(DbError::new(
                ErrorKind::StorageCorrupt,
                format!("Index count ({index_count}) exceeds limit of {MAX_INDEXES}"),
            ));
        }
        for _ in 0..index_count {
            let name = body.read_string(MAX_IDENTIFIER_BYTES, "index name")?;
            let table_name = body.read_string(MAX_IDENTIFIER_BYTES, "index table")?;
            let column_name = body.read_string(MAX_IDENTIFIER_BYTES, "index column")?;
            let unique_byte = body.read_u8("index unique flag")?;
            let unique = match unique_byte {
                0 => false,
                1 => true,
                other => {
                    return Err(DbError::new(
                        ErrorKind::StorageCorrupt,
                        format!("Invalid index unique flag {other} for index '{name}'"),
                    ));
                }
            };
            db.add_index(IndexDef {
                name,
                table_name,
                column_name,
                unique,
            })
            .map_err(|err| {
                DbError::new(
                    ErrorKind::StorageCorrupt,
                    format!("Invalid secondary index in snapshot: {}", err.message),
                )
            })?;
        }

        let kv_count = body.read_u32("v2 kv count")? as usize;
        if kv_count > MAX_KV_ENTRIES {
            return Err(DbError::new(
                ErrorKind::StorageCorrupt,
                format!("KV count ({kv_count}) exceeds limit of {MAX_KV_ENTRIES}"),
            ));
        }
        for _ in 0..kv_count {
            let key = body.read_string(MAX_TEXT_BYTES, "kv key")?;
            let value = body.read_string(MAX_TEXT_BYTES, "kv value")?;
            let expires_at_ms = body.read_i64("kv expires_at_ms")?;
            if expires_at_ms < 0 {
                return Err(DbError::new(
                    ErrorKind::StorageCorrupt,
                    format!("Negative KV expiration timestamp ({expires_at_ms}) in snapshot"),
                ));
            }
            db.kv_set(key, value, expires_at_ms).map_err(|err| {
                DbError::new(
                    ErrorKind::StorageCorrupt,
                    format!("Invalid KV entry in snapshot: {}", err.message),
                )
            })?;
        }
    }

    if body.remaining() != 0 {
        return Err(DbError::new(
            ErrorKind::StorageCorrupt,
            format!(
                "Snapshot contains {} unexpected trailing bytes after last table",
                body.remaining()
            ),
        ));
    }

    db.validate_all().map_err(|err| {
        DbError::new(
            ErrorKind::StorageCorrupt,
            format!(
                "Snapshot referential integrity check failed: {}",
                err.message
            ),
        )
    })?;

    Ok(db)
}

fn read_value(
    reader: &mut ByteReader<'_>,
    table_name: &str,
    row_idx: usize,
    col_idx: usize,
) -> Result<Value, DbError> {
    let tag = reader.read_u8("cell value tag")?;
    match tag {
        VALUE_TAG_NULL => Ok(Value::Null),
        VALUE_TAG_INTEGER => Ok(Value::Integer(reader.read_i64("integer cell")?)),
        VALUE_TAG_TEXT => Ok(Value::Text(
            reader.read_string(MAX_TEXT_BYTES, "text cell")?,
        )),
        VALUE_TAG_BOOLEAN => {
            let raw_bool = reader.read_u8("boolean cell")?;
            match raw_bool {
                0 => Ok(Value::Boolean(false)),
                1 => Ok(Value::Boolean(true)),
                other => Err(DbError::new(
                    ErrorKind::StorageCorrupt,
                    format!(
                        "Invalid boolean byte {other} at '{table_name}' row {row_idx} col {col_idx}"
                    ),
                )),
            }
        }
        other => Err(DbError::new(
            ErrorKind::StorageCorrupt,
            format!("Unknown cell value tag {other} at '{table_name}' row {row_idx} col {col_idx}"),
        )),
    }
}

/// Decodes snapshot bytes and returns structured header + hex metadata for inspection.
pub fn inspect_snapshot_bytes(bytes: &[u8]) -> Result<SnapshotInspection, DbError> {
    let db = decode_snapshot(bytes)?;
    let payload_len = u64::from_le_bytes(bytes[12..20].try_into().expect("header length verified"));
    let version = u16::from_le_bytes(bytes[8..10].try_into().expect("header length verified"));
    let flags = u16::from_le_bytes(bytes[10..12].try_into().expect("header length verified"));

    let tables = db
        .tables()
        .map(|t| TableBinarySummary {
            name: t.schema.name.clone(),
            column_count: t.schema.columns.len(),
            row_count: t.rows.len(),
        })
        .collect();

    Ok(SnapshotInspection {
        magic: String::from_utf8_lossy(&bytes[0..8]).to_string(),
        version,
        flags,
        total_bytes: bytes.len(),
        payload_len,
        table_count: db.table_count(),
        tables,
        header_hex: format_hex(&bytes[..SNAPSHOT_HEADER_LEN]),
        sample_hex: format_hex(&bytes[..bytes.len().min(128)]),
    })
}

fn format_hex(slice: &[u8]) -> String {
    slice
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<Vec<_>>()
        .join(" ")
}

fn write_str(out: &mut Vec<u8>, s: &str) -> Result<(), DbError> {
    let len = u32::try_from(s.len())
        .map_err(|_| DbError::new(ErrorKind::LimitExceeded, "String length exceeds u32"))?;
    out.extend_from_slice(&len.to_le_bytes());
    out.extend_from_slice(s.as_bytes());
    Ok(())
}

struct ByteReader<'a> {
    data: &'a [u8],
    pos: usize,
}

impl<'a> ByteReader<'a> {
    const fn new(data: &'a [u8]) -> Self {
        Self { data, pos: 0 }
    }

    const fn remaining(&self) -> usize {
        self.data.len().saturating_sub(self.pos)
    }

    fn read_exact(&mut self, len: usize, label: &str) -> Result<&'a [u8], DbError> {
        if len > self.remaining() {
            return Err(DbError::new(
                ErrorKind::StorageCorrupt,
                format!(
                    "Unexpected end of snapshot while reading {label}: needed {len} bytes, {} remaining",
                    self.remaining()
                ),
            ));
        }
        let end = self.pos + len;
        let slice = &self.data[self.pos..end];
        self.pos = end;
        Ok(slice)
    }

    fn read_u8(&mut self, label: &str) -> Result<u8, DbError> {
        Ok(self.read_exact(1, label)?[0])
    }

    fn read_u16(&mut self, label: &str) -> Result<u16, DbError> {
        let bytes: [u8; 2] = self.read_exact(2, label)?.try_into().expect("2 bytes");
        Ok(u16::from_le_bytes(bytes))
    }

    fn read_u32(&mut self, label: &str) -> Result<u32, DbError> {
        let bytes: [u8; 4] = self.read_exact(4, label)?.try_into().expect("4 bytes");
        Ok(u32::from_le_bytes(bytes))
    }

    fn read_u64(&mut self, label: &str) -> Result<u64, DbError> {
        let bytes: [u8; 8] = self.read_exact(8, label)?.try_into().expect("8 bytes");
        Ok(u64::from_le_bytes(bytes))
    }

    fn read_i64(&mut self, label: &str) -> Result<i64, DbError> {
        let bytes: [u8; 8] = self.read_exact(8, label)?.try_into().expect("8 bytes");
        Ok(i64::from_le_bytes(bytes))
    }

    fn read_string(&mut self, max_len: usize, label: &str) -> Result<String, DbError> {
        let len = self.read_u32(label)? as usize;
        if len > max_len {
            return Err(DbError::new(
                ErrorKind::StorageCorrupt,
                format!("Encoded {label} length ({len} bytes) exceeds limit of {max_len} bytes"),
            ));
        }
        let raw = self.read_exact(len, label)?;
        if raw.contains(&0) {
            return Err(DbError::new(
                ErrorKind::StorageCorrupt,
                format!("NUL byte is not permitted in {label}"),
            ));
        }
        std::str::from_utf8(raw)
            .map(ToOwned::to_owned)
            .map_err(|_| {
                DbError::new(
                    ErrorKind::StorageCorrupt,
                    format!("Invalid UTF-8 bytes in {label}"),
                )
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_tiny_db() -> Database {
        let mut db = Database::new();
        let schema = TableSchema::new(
            "t",
            vec![
                Column::new("id", DataType::Integer, false, true),
                Column::new("ok", DataType::Boolean, true, false),
            ],
        );
        let mut table = Table::new(schema);
        table
            .rows
            .push(Row::new(vec![Value::Integer(1), Value::Boolean(true)]));
        table
            .rows
            .push(Row::new(vec![Value::Integer(2), Value::Null]));
        db.add_table(table).unwrap();
        db
    }

    /// STORAGE-022: Hand-constructed golden byte vector independent of `encode_snapshot`.
    fn hand_crafted_golden_bytes() -> Vec<u8> {
        let mut payload = Vec::new();
        payload.extend_from_slice(&1u32.to_le_bytes()); // table_count = 1
        payload.extend_from_slice(&1u32.to_le_bytes()); // table_name len = 1
        payload.extend_from_slice(b"t"); // table_name = "t"
        payload.extend_from_slice(&2u32.to_le_bytes()); // column_count = 2
        // col 0: id INTEGER PRIMARY KEY (not nullable -> bits = 0b10)
        payload.extend_from_slice(&2u32.to_le_bytes());
        payload.extend_from_slice(b"id");
        payload.push(1); // INTEGER
        payload.push(0b10); // PK, NOT NULL
        // col 1: ok BOOLEAN nullable (bits = 0b01)
        payload.extend_from_slice(&2u32.to_le_bytes());
        payload.extend_from_slice(b"ok");
        payload.push(3); // BOOLEAN
        payload.push(0b01); // nullable
        // row_count = 2
        payload.extend_from_slice(&2u32.to_le_bytes());
        // row 0: (1, true) => 1+8 + 1+1 = 11 bytes
        payload.extend_from_slice(&11u32.to_le_bytes());
        payload.push(1); // integer tag
        payload.extend_from_slice(&1i64.to_le_bytes());
        payload.push(3); // bool tag
        payload.push(1); // true
        // row 1: (2, NULL) => 1+8 + 1 = 10 bytes
        payload.extend_from_slice(&10u32.to_le_bytes());
        payload.push(1); // integer tag
        payload.extend_from_slice(&2i64.to_le_bytes());
        payload.push(0); // null tag

        let mut bytes = Vec::new();
        bytes.extend_from_slice(b"RUSTDB01");
        bytes.extend_from_slice(&1u16.to_le_bytes());
        bytes.extend_from_slice(&0u16.to_le_bytes());
        bytes.extend_from_slice(&(payload.len() as u64).to_le_bytes());
        bytes.extend_from_slice(&payload);
        bytes
    }

    #[test]
    fn golden_bytes_match_encoder_and_decode_exact_db() {
        let db = sample_tiny_db();
        let golden = hand_crafted_golden_bytes();
        let encoded = encode_snapshot(&db).unwrap();
        assert_eq!(encoded, golden);
        assert_eq!(decode_snapshot(&golden).unwrap(), db);
    }

    #[test]
    fn every_byte_truncation_is_rejected_without_panic() {
        let bytes = encode_snapshot(&sample_tiny_db()).unwrap();
        for len in 0..bytes.len() {
            let err = decode_snapshot(&bytes[..len]).unwrap_err();
            assert_eq!(err.kind, ErrorKind::StorageCorrupt);
        }
    }

    #[test]
    fn rejects_header_payload_and_tag_corruptions() {
        let valid = encode_snapshot(&sample_tiny_db()).unwrap();

        // STORAGE-001: bad magic
        let mut bad_magic = valid.clone();
        bad_magic[0] = b'X';
        assert_eq!(
            decode_snapshot(&bad_magic).unwrap_err().kind,
            ErrorKind::StorageCorrupt
        );

        // STORAGE-002: unknown version
        let mut bad_ver = valid.clone();
        bad_ver[8..10].copy_from_slice(&99u16.to_le_bytes());
        assert_eq!(
            decode_snapshot(&bad_ver).unwrap_err().kind,
            ErrorKind::StorageCorrupt
        );

        // STORAGE-003: unknown flags
        let mut bad_flags = valid.clone();
        bad_flags[10..12].copy_from_slice(&1u16.to_le_bytes());
        assert_eq!(
            decode_snapshot(&bad_flags).unwrap_err().kind,
            ErrorKind::StorageCorrupt
        );

        // STORAGE-004: oversized payload length
        let mut huge_payload = valid.clone();
        huge_payload[12..20].copy_from_slice(&u64::MAX.to_le_bytes());
        assert_eq!(
            decode_snapshot(&huge_payload).unwrap_err().kind,
            ErrorKind::StorageCorrupt
        );

        // STORAGE-005: short payload length
        let mut short_payload = valid.clone();
        short_payload[12..20].copy_from_slice(&4u64.to_le_bytes());
        assert_eq!(
            decode_snapshot(&short_payload).unwrap_err().kind,
            ErrorKind::StorageCorrupt
        );

        // STORAGE-016: trailing byte
        let mut trailing = valid.clone();
        trailing.push(0xFF);
        assert_eq!(
            decode_snapshot(&trailing).unwrap_err().kind,
            ErrorKind::StorageCorrupt
        );

        // STORAGE-013: huge table count (u32::MAX) without OOM
        let mut huge_tables = valid.clone();
        huge_tables[20..24].copy_from_slice(&u32::MAX.to_le_bytes());
        assert_eq!(
            decode_snapshot(&huge_tables).unwrap_err().kind,
            ErrorKind::StorageCorrupt
        );
    }

    #[test]
    fn rejects_invalid_utf8_bool_tags_and_row_integrity_violations() {
        let mut valid_with_text = Database::new();
        let mut tbl = Table::new(TableSchema::new(
            "items",
            vec![
                Column::new("id", DataType::Integer, false, true),
                Column::new("label", DataType::Text, false, false),
                Column::new("flag", DataType::Boolean, true, false),
            ],
        ));
        tbl.rows.push(Row::new(vec![
            Value::Integer(1),
            Value::Text("Alpha".to_string()),
            Value::Boolean(true),
        ]));
        tbl.rows.push(Row::new(vec![
            Value::Integer(2),
            Value::Text("Beta".to_string()),
            Value::Boolean(false),
        ]));
        valid_with_text.add_table(tbl).unwrap();
        let bytes = encode_snapshot(&valid_with_text).unwrap();

        // STORAGE-008: invalid UTF-8 inside "Alpha"
        let alpha_pos = bytes
            .windows(5)
            .position(|w| w == b"Alpha")
            .expect("Alpha present");
        let mut bad_utf8 = bytes.clone();
        bad_utf8[alpha_pos] = 0xFF;
        assert_eq!(
            decode_snapshot(&bad_utf8).unwrap_err().kind,
            ErrorKind::StorageCorrupt
        );

        // STORAGE-011: invalid boolean byte (2)
        let mut bad_bool = bytes.clone();
        let last = bad_bool.len() - 1;
        bad_bool[last] = 2;
        assert_eq!(
            decode_snapshot(&bad_bool).unwrap_err().kind,
            ErrorKind::StorageCorrupt
        );

        // STORAGE-009: unknown column type tag (9)
        let label_pos = bytes
            .windows(5)
            .position(|w| w == b"label")
            .expect("label col present");
        let mut bad_type_tag = bytes.clone();
        bad_type_tag[label_pos + 5] = 9;
        assert_eq!(
            decode_snapshot(&bad_type_tag).unwrap_err().kind,
            ErrorKind::StorageCorrupt
        );
    }
}
