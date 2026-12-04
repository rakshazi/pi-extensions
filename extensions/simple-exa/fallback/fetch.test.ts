import assert from "node:assert/strict";
import * as http from "node:http";
import { afterEach, beforeEach, test } from "node:test";

import { fetchFallbackPage } from "./fetch.ts";
import type { HostLookup } from "./guard.ts";
import { type RepairModel, RepairRunner } from "./repair.ts";

interface CapturedRequest {
	method: string;
	path: string;
	headers: http.IncomingHttpHeaders;
}

type Responder = (request: CapturedRequest, response: http.ServerResponse) => void;

const captured: CapturedRequest[] = [];
let respond: Responder;
let server: http.Server;
let origin: string;

const echoModel: RepairModel = {
	label: "test/echo",
	async complete(_system, user) {
		return user.replace(/^<markdown_to_repair>\n?/, "").replace(/\n?<\/markdown_to_repair>$/, "");
	},
};

const lookup: HostLookup = async () => {
	const address = "93.184.216.34";
	return [{ address }];
};

const fetchImpl: typeof fetch = (input, init) => {
	const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
	const url = new URL(raw);
	return fetch(`${origin}${url.pathname}${url.search}`, init);
};

function htmlResponse(response: http.ServerResponse, title: string, body: string): void {
	response.writeHead(200, { "content-type": "text/html; charset=utf-8", connection: "close" });
	response.end(`<!doctype html><html><head><title>${title}</title></head><body><article><h1>${title}</h1>${body}</article></body></html>`);
}

beforeEach(async () => {
	captured.length = 0;
	respond = (_request, response) => htmlResponse(response, "Default page", "<p>Default page body with enough words to look like an article for the extractor.</p>");
	server = http.createServer((request, response) => {
		const item = { method: request.method ?? "", path: request.url ?? "", headers: request.headers };
		captured.push(item);
		respond(item, response);
	});
	const listening = Promise.withResolvers<void>();
	server.listen(0, "127.0.0.1", listening.resolve);
	await listening.promise;
	const address = server.address();
	const port = typeof address === "object" && address !== null ? address.port : 0;
	origin = `http://127.0.0.1:${port}`;
});

afterEach(async () => {
	server.closeAllConnections();
	const closed = Promise.withResolvers<void>();
	server.close(() => closed.resolve());
	await closed.promise;
});

test("an article page comes back with its title and a leading heading", async () => {
	respond = (_request, response) =>
		htmlResponse(
			response,
			"Local Test Article",
			"<p>This is the first paragraph of a local test article. It has enough words for Readability to accept the page as a real article with a clear title.</p>",
		);
	const page = await fetchFallbackPage("http://test.invalid/post", {
		runner: new RepairRunner({ model: echoModel }),
		maxCharacters: 4000,
		fetchImpl,
		lookup,
	});
	assert.equal(page.ok, true);
	assert.match(page.title, /Local Test Article/);
	assert.match(page.markdown, /first paragraph/);
	assert.equal(page.markdown.split("\n")[0], "# Local Test Article");
	assert.equal(page.model, "test/echo");
	assert.equal(page.error, "");
});

test("a redirect is followed to the new page", async () => {
	respond = (request, response) => {
		if (request.path === "/old") {
			response.writeHead(302, { location: "/new", connection: "close" });
			response.end();
			return;
		}
		htmlResponse(
			response,
			"New page",
			"<p>The new body wins after the redirect. It carries enough words to be treated as an article by the extractor.</p>",
		);
	};
	const page = await fetchFallbackPage("http://test.invalid/old", {
		runner: new RepairRunner({ model: echoModel }),
		maxCharacters: 4000,
		fetchImpl,
		lookup,
	});
	assert.equal(page.ok, true);
	assert.match(page.markdown, /new body wins/);
});

test("an HTTP error comes back as a failed page", async () => {
	respond = (_request, response) => {
		response.writeHead(404, { "content-type": "text/plain", connection: "close" });
		response.end("missing");
	};
	const page = await fetchFallbackPage("http://test.invalid/missing", {
		runner: new RepairRunner({ model: echoModel }),
		maxCharacters: 4000,
		fetchImpl,
		lookup,
	});
	assert.equal(page.ok, false);
	assert.ok(page.error.startsWith("HTTP 404"));
});

test("server Markdown skips the model and keeps its frontmatter title", async () => {
	respond = (_request, response) => {
		response.writeHead(200, { "content-type": "text/markdown", connection: "close" });
		response.end("---\ntitle: Server Title\n---\n\nBody text here.");
	};
	const page = await fetchFallbackPage("http://test.invalid/page.md", {
		runner: new RepairRunner({
			model: {
				label: "test/throw",
				async complete() {
					throw new Error("the model must not run for server Markdown");
				},
			},
		}),
		maxCharacters: 4000,
		fetchImpl,
		lookup,
	});
	assert.equal(page.ok, true);
	assert.equal(page.title, "Server Title");
	assert.match(page.markdown, /Body text here/);
});

test("plain text comes back as it was served", async () => {
	respond = (_request, response) => {
		response.writeHead(200, { "content-type": "text/plain; charset=utf-8", connection: "close" });
		response.end("Plain text body\nsecond line");
	};
	const page = await fetchFallbackPage("http://test.invalid/notes.txt", {
		runner: new RepairRunner({ model: echoModel }),
		maxCharacters: 4000,
		fetchImpl,
		lookup,
	});
	assert.equal(page.ok, true);
	assert.equal(page.title, "Plain text body");
	assert.equal(page.markdown, "Plain text body\nsecond line");
});
