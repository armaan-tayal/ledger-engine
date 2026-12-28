import { chromium } from "playwright";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import assert from "node:assert/strict";
import { database, migrate } from "../src/db";
import { issueKeys } from "../src/access";
import { appFor } from "../src/api";

async function suite() {
  const admin = database();
  const schema = "ui_" + randomUUID().replaceAll("-", "");
  await admin.query("CREATE SCHEMA " + schema);
  const db = new Pool({
    ...admin.options,
    options: "-c search_path=" + schema,
  });
  const keys = issueKeys();
  const app = await appFor(db, keys);
  let browser;
  try {
    await migrate(db);
    await app.listen(0, "127.0.0.1");
    browser = await chromium.launch({
      executablePath: process.env.CHROME_PATH || undefined,
    });
    const p = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    const errors: string[] = [];
    p.on("pageerror", (e) => {
      console.error(e.message);
      errors.push(e.message);
    });
    p.on("response", (r) => {
      if (!r.ok()) console.log(r.status(), new URL(r.url()).pathname);
    });
    p.setDefaultTimeout(6000);
    const button = (name: string) =>
      p.getByRole("button", { name, exact: true }).click();
    const see = (text: string) =>
      p.getByText(text, { exact: false }).first().waitFor();
    const fill = (name: string, value: string) =>
      p
        .locator('input[name="' + name + '"]')
        .first()
        .fill(value);
    await p.goto(await app.getUrl());
    const checkBrand = async () => {
      const brands = p.locator(".wordmark");
      await brands.first().waitFor();
      assert.ok(
        await brands.evaluateAll((nodes) =>
          nodes.every((node) =>
            getComputedStyle(node).fontFamily.startsWith(
              '"Nunito Variable"',
            ),
          ),
        ),
      );
    };
    await checkBrand();
    await p.getByPlaceholder("Role token").fill(keys.admin);
    await button("Open console");
    await see("Explore ledger");
    await checkBrand();
    await button("Switch to light theme");
    assert.equal(await p.evaluate(() => location.hash), "#light");
    await p.reload();
    await p.getByPlaceholder("Role token").fill(keys.admin);
    await button("Open console");
    await button("Switch to dark theme");
    assert.equal(await p.locator("html").getAttribute("data-theme"), "dark");
    if (process.env.SHOTS)
      await p.screenshot({ path: "/tmp/landing-empty.png" });
    await button("Open accounts").catch(async (e) => {
      console.log(await p.locator("body").innerText());
      throw e;
    });
    for (const id of ["alice", "bob"]) {
      await fill("id", id);
      await button("Create account");
      await see("Account ready: " + id);
    }
    await button("Ledger");
    await button("Send transfer");
    await see("POSTED ·");
    await p.locator("button.link").first().click();
    await see("Remaining: ₹100");
    await p.locator("dialog input").fill("25");
    await button("Refund");
    await see("Refund posted");
    await fill("amount", "78000");
    await button("Send transfer");
    await see("REVIEW ·");
    await p.getByRole("button", { name: /Risk review/ }).click();
    await p.getByRole("button", { name: /approve/i }).click();
    await see("Decision recorded");
    await button("Payouts");
    await p.locator("select[name=mode]").selectOption("mismatch");
    await button("Queue payout");
    await see("Queued.");
    await button("Process queue now");
    await see("Queue processed");
    await button("Reconciliation");
    await button("Run reconciliation");
    await see("AMOUNT_MISMATCH");
    await button("Failure lab");
    await button("Run retry test");
    await see("100 retries · 1 unique ID · POSTED");
    await button("Audit trail");
    await see("APPROVED");
    await button("Ledger");
    await see("PARTIALLY REFUNDED");
    await button("Go to home");
    await see("View posting");
    await button("Search postings");
    await p.getByPlaceholder("Search reference or account").fill("alice");
    await p.keyboard.press("Escape");
    await button("Next transfer");
    await button("Previous transfer");
    await button("View posting");
    await see("Remaining: ₹100");
    await button("Close");
    await button("Go to home");
    await button("Switch to light theme");
    for (const width of [1440, 1024, 941, 768, 430, 410, 390, 375, 360, 320]) {
      await p.setViewportSize({ width, height: width === 1440 ? 840 : 860 });
      await p.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(
          document.getAnimations().map((a) => a.finished.catch(() => {})),
        );
      });
      await button("Next account");
      await checkBrand();
      const fonts = await p.evaluate(() =>
        [
          ".intro h1",
          ".intro p",
          ".pills button",
          ".metrics strong",
          ".story strong",
        ].map((selector) =>
          getComputedStyle(document.querySelector(selector)!)
            .fontFamily.split(",")[0]
            .replaceAll('"', ""),
        ),
      );
      assert.deepEqual(fonts, [
        "Playfair Display Variable",
        ...Array(4).fill("Google Sans Variable"),
      ]);
      assert.equal(await p.locator(".cardBottom button").textContent(), "bob");
      await button("Hide balance");
      await see("••••••");
      await button("Show balance");
      await button("Previous account");
      await button("Search postings");
      await p.getByPlaceholder("Search reference or account").fill("alice");
      await p.locator(".result").first().waitFor();
      await p.keyboard.press("Escape");
      await p.evaluate(async () => {
        await Promise.all(
          document.getAnimations().map((a) => a.finished.catch(() => {})),
        );
      });
      assert.ok(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        "overflow at " + width,
      );
      if (process.env.SHOTS)
        await p.screenshot({
          path: "/tmp/home-" + width + ".png",
          fullPage: true,
        });
    }
    await button("Explore ledger");
    await see("PARTIALLY REFUNDED");
    await button("Switch to dark theme");
    await button("Switch to light theme");
    await p.setViewportSize({ width: 1400, height: 900 });
    if (process.env.SHOTS)
      await p.screenshot({ path: "/tmp/ledger-desktop.png" });
    await p.setViewportSize({ width: 390, height: 844 });
    assert.ok(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    if (process.env.SHOTS)
      await p.screenshot({ path: "/tmp/ledger-mobile.png" });
    for (const width of [390, 320, 430, 768, 1440]) {
      await p.setViewportSize({ width, height: 844 });
      for (const page of [
        "Accounts",
        "Risk review",
        "Payouts",
        "Reconciliation",
        "Audit trail",
        "Failure lab",
        "Ledger",
      ]) {
        if (width <= 760) await button("Pages");
        await p.locator("nav button").filter({ hasText: page }).click();
        await p
          .getByRole("heading", { level: 1, name: page, exact: true })
          .waitFor();
        assert.equal(
          await p.locator("html").getAttribute("data-theme"),
          "light",
        );
        if (width === 390) {
          await button("Switch to dark theme");
          assert.equal(
            await p.locator("html").getAttribute("data-theme"),
            "dark",
          );
          await button("Switch to light theme");
        }
        await p.evaluate(() => document.fonts.ready);
        await checkBrand();
        assert.ok(
          await p.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
          page + " at " + width,
        );
        if (width <= 760)
          assert.ok(
            await p.evaluate(() =>
              Array.from(
                document.querySelectorAll(".scroll,form,section"),
              ).every((el) => el.scrollWidth <= el.clientWidth + 1),
            ),
            page + " overflow at " + width,
          );
        if (process.env.SHOTS && width === 390)
          await p.screenshot({ path: "/tmp/screen-" + page + ".png" });
      }
    }
    assert.deepEqual(errors, []);
    assert.equal(
      (
        await db.query(
          "SELECT id FROM journal WHERE debit='alice' AND credit='bob'",
        )
      ).rowCount,
      3,
    );
    console.log(
      "PASS: browser authentication, wallets, transfer, partial refund, approval, payout, discrepancy, retries, audit and mobile width",
    );
  } finally {
    await browser?.close();
    await app.close();
    await db.end();
    await admin.query("DROP SCHEMA " + schema + " CASCADE");
    await admin.end();
  }
}
suite().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
