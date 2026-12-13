import { renderLayout } from "../lib/layout.mjs";
import { ROUTES } from "../lib/routes.mjs";

export function renderNotFound({ site }) {
  const content = `<section class="page-head">
  <div class="container">
    <span class="kicker">404</span>
    <h1>This page does not exist.</h1>
    <p class="lead">The address may be mistyped, or the page moved during a documentation reorganisation.</p>
    <div class="btn-row page-meta">
      <a class="btn btn-primary" href="/docs/">Open the documentation</a>
      <a class="btn btn-secondary" href="/">Go to the home page</a>
    </div>
    <p class="meta page-meta">Looking for something specific? <a href="${ROUTES.quickstart}">Run your first query</a>, <a href="${ROUTES.compatibility}">read supported SQL</a>, or <a href="/downloads/">check downloads</a>.</p>
  </div>
</section>`;
  return renderLayout({
    title: "Page not found",
    description: "The requested RustDB page could not be found.",
    path: "/404.html",
    content,
    site,
    noindex: true,
  });
}
