import assert from "node:assert/strict";
import { test } from "node:test";

import { extractArticle, extractRedditComments, titleFromMarkdown } from "./site.ts";

test("Readability extracts a normal article", () => {
	const html = `<!doctype html><html><head><title>Local Test Article</title></head><body><nav>skip me</nav><article>
		<h1>Local Test Article</h1>
		<p>This is the first paragraph of a local test article. It has enough words for Readability to accept the page as a real article with useful content and a clear title.</p>
		<p>This is the second paragraph. It repeats the point that the article is long enough, carries a title, and has several sentences that should survive the extraction step.</p>
		<p>This is the third paragraph. It exists so the character threshold is met without relying on navigation, comments, or other boilerplate around the article body.</p>
	</article><footer>also skip me</footer></body></html>`;
	const article = extractArticle(html, "https://example.com/post");
	assert.match(article.title, /Local Test Article/);
	assert.ok(article.blocks.length > 0);
	assert.match(article.text, /first paragraph/);
});

test("X metadata gives a tweet body when the page is a login shell", () => {
	const html = `<!doctype html><html><head>
		<title>jack (@jack) on X</title>
		<meta property="og:title" content="jack (@jack) on X">
		<meta property="og:description" content="just setting up my twttr">
	</head><body><main><h2>Post</h2><p>Log in or sign up for X.</p></main></body></html>`;
	const article = extractArticle(html, "https://x.com/jack/status/20");
	assert.match(article.title, /jack/);
	assert.match(article.text, /just setting up my twttr/);
	assert.match(article.blocks.join("\n"), /just setting up my twttr/);
});

test("bot challenge shells are reported as errors", () => {
	const html = `<!doctype html><html><head><title>Attention Required</title></head><body><main><p>Checking your browser before accessing this site.</p></main></body></html>`;
	assert.throws(() => extractArticle(html, "https://example.com/blocked"), /Blocked or JavaScript-only/);
});

test("server Markdown frontmatter gives the title", () => {
	assert.equal(titleFromMarkdown("---\ntitle: \"Example Page\"\n---\n\nBody", "fallback"), "Example Page");
	assert.equal(titleFromMarkdown("# Heading\n\nBody", "fallback"), "Heading");
	assert.equal(titleFromMarkdown("Plain text", "fallback"), "fallback");
});

test("Reddit comment embeds keep author, score and body", () => {
	const html = `<div class="reddit-link"><small><a href="/user/alice"><b>alice</b></a> <span>3 points</span></small><div class="md"><p>Hello <a href="https://x.test">world</a></p></div></div>
	<div class="reddit-link"><small><a href="/user/AutoModerator"><b>AutoModerator</b></a></small><div class="md"><p>Rules</p></div></div>`;
	const markdown = extractRedditComments(html, "https://www.reddit.com/r/test/comments/abc/");
	assert.match(markdown, /\*\*alice\*\* \(3 points\)/);
	assert.match(markdown, /Hello \[world\]\(https:\/\/x.test\)/);
	assert.doesNotMatch(markdown, /AutoModerator/);
});
