import express from "express";
import { chromium } from "playwright";
import { once } from "node:events";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
async function check() {
  for (const file of readdirSync("portfolio/assets").filter((f) =>
    f.endsWith(".js"),
  )) {
    assert.doesNotMatch(
      readFileSync("portfolio/assets/" + file, "utf8"),
      /sandbox-demo|\/api\/v1\/|postgres:\/\//,
    );
  }
  const server = express()
    .use(express.static("portfolio"))
    .listen(0, "127.0.0.1");
  await once(server, "listening");
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
  });
  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const base = "http://127.0.0.1:" + address.port;
    for (const width of [390, 1440]) {
      const p = await browser.newPage({
        viewport: { width, height: 900 },
        reducedMotion: "reduce",
      });
      p.setDefaultTimeout(6000);
      const errors: string[] = [];
      p.on("pageerror", (e) => errors.push(e.message));
      p.on("request", (r) => {
        if (
          r.method() !== "GET" ||
          new URL(r.url()).origin !== base ||
          r.url().includes("/api/")
        )
          errors.push(r.method() + " " + r.url());
      });
      const click = (name: string) =>
        p.getByRole("button", { name, exact: true }).click();
      await p.goto(base);
      await p.getByText("Read-only demo", { exact: false }).first().waitFor();
      await click("Switch to light theme");
      await click("View posting");
      await p.locator("dialog").waitFor();
      assert.equal(await p.locator("dialog form").count(), 0);
      await click("Close");
      for (const title of [
        "Accounts",
        "Risk review",
        "Payouts",
        "Reconciliation",
        "Audit trail",
        "Failure lab",
        "Ledger",
      ]) {
        if (width < 761) await click("Pages");
        await p.locator("nav button").filter({ hasText: title }).click();
        await p
          .getByRole("heading", { name: title, exact: true, level: 1 })
          .waitFor();
        assert.equal(await p.locator("form").count(), 0);
        assert.equal(
          await p
            .getByRole("button", {
              name: /approve|reject|queue payout|run reconciliation|run retry|send transfer|refund|reverse in full/i,
            })
            .count(),
          0,
        );
        assert.ok(
          await p.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        );
      }
      assert.deepEqual(errors, []);
      console.log(
        "PASS",
        width,
        "px: read-only homepage, posting details and seven pages; no API or external requests",
      );
      await p.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
}
check().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
