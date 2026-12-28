import express from "express";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { chromium } from "playwright";

// Exercise the static build and its configured upstream without a Vercel login.
async function test(localOrigin?: string) {
  const cfg = JSON.parse(readFileSync("vercel.json", "utf8"));
  const route = cfg.rewrites[0];
  assert.equal(route.source, "/api/v1/:path*");
  assert.match(route.destination, /^https:\/\/.+\/api\/v1\/:path\*$/);
  const destination = localOrigin
    ? localOrigin + "/api/v1/:path*"
    : route.destination;
  const proxy = express();
  proxy.use(express.json());
  proxy.use("/api/v1", async (req, res) => {
    const url = destination.replace(":path*", req.path.slice(1));
    const headers = new Headers({ "Content-Type": "application/json" });
    for (const key of ["x-demo-session", "idempotency-key"]) {
      const v = req.get(key);
      if (v) headers.set(key, v);
    }
    const r = await fetch(url, {
      method: req.method,
      headers,
      body: req.method === "GET" ? undefined : JSON.stringify(req.body),
    });
    res
      .status(r.status)
      .type("json")
      .send(await r.text());
  });
  proxy.use(express.static(cfg.outputDirectory));
  const server = proxy.listen(0, "127.0.0.1");
  await once(server, "listening");
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
  });
  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const base =
      (!localOrigin && process.env.FRONTEND_URL) ||
      "http://127.0.0.1:" + address.port;
    const pages = await Promise.all(
      [390, 1440].map(async (width, i) => {
        const p = await browser.newPage({ viewport: { width, height: 900 } });
        p.setDefaultTimeout(30000);
        const click = (name: string) =>
          p.getByRole("button", { name, exact: true }).click();
        await p.goto(base);
        await p.locator(".cardTop .wordmark").first().waitFor();
        await p.evaluate(() => document.fonts.ready.then(() => true));
        if (localOrigin)
          await p.screenshot({
            path: "dist/ci-screens/home-" + width + ".png",
            fullPage: true,
          });
        assert.ok(
          await p.evaluate(
            () =>
              [...document.fonts].some(
                (f) => f.family.includes("Nunito") && f.status === "loaded",
              ) &&
              Array.from(document.querySelectorAll(".wordmark")).every(
                (el) =>
                  getComputedStyle(el).fontFamily.startsWith(
                    '"Nunito Variable"',
                  ) && getComputedStyle(el).fontWeight === "780",
              ),
          ),
          "Nunito wordmark missing at " + width,
        );
        await click("New transfer");
        await p.locator("input[name=amount]").fill(i ? "225" : "100");
        await click("Send transfer");
        const total = i ? "₹19,425" : "₹19,300";
        await p.getByText(total, { exact: true }).waitFor();
        return { p, click, total, width };
      }),
    );
    for (const { p, click, total, width } of pages) {
      await click("Refresh");
      await p.locator("main[aria-busy=false]").waitFor();
      await p.getByText(total, { exact: true }).waitFor();
      await p.getByText("Balanced", { exact: true }).waitFor();
      await p.reload();
      await p.getByRole("button", { name: "9 Postings" }).waitFor();
      assert.ok(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      console.log(
        "PASS",
        width,
        "px: independent transfer, balanced ledger, reload reset",
      );
    }
  } finally {
    await browser.close();
    server.close();
  }
}
async function run() {
  if (process.env.LOCAL_DEMO !== "1") return test();
  const { recruiterApp } = await import("../src/recruiter");
  const { app, close } = await recruiterApp();
  try {
    await app.listen(0, "127.0.0.1");
    await test(await app.getUrl());
  } finally {
    await close();
  }
}
run().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
