#!/usr/bin/env node

import fs from "node:fs/promises";
import path from "node:path";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";

function help() {
  console.log(`Usage:
  node scripts/register_medoxie_email.mjs --email <email> [options]

Options:
  --email <email>           Email for signup/login (required)
  --url <url>               Target url (default: https://www.medoxie.com)
  --code <otp>              Verification code (optional)
  --headful                 Run visible browser window
  --timeout-ms <ms>         Timeout in ms (default: 90000)
  --out <path>              Output JSON path (default: ./medoxie-signup-result.json)
  --storage-state <path>    Playwright storage state file (optional)
  --help                    Show this help
`);
}

function parseArgs(argv) {
  const args = {
    email: "",
    url: "https://www.medoxie.com",
    code: "",
    headful: false,
    timeoutMs: 90000,
    out: "./medoxie-signup-result.json",
    storageState: "",
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);

    if (key === "headful") {
      args.headful = true;
      continue;
    }
    if (key === "help") {
      args.help = true;
      continue;
    }

    const next = argv[i + 1];
    if (!next || next.startsWith("--")) continue;
    i += 1;

    switch (key) {
      case "email":
        args.email = next.trim();
        break;
      case "url":
        args.url = next.trim();
        break;
      case "code":
        args.code = next.trim();
        break;
      case "timeout-ms":
        args.timeoutMs = Number.parseInt(next, 10) || args.timeoutMs;
        break;
      case "out":
        args.out = next.trim();
        break;
      case "storage-state":
        args.storageState = next.trim();
        break;
      default:
        break;
    }
  }

  return args;
}

async function loadPlaywright() {
  try {
    return await import("playwright");
  } catch (err) {
    console.error("Playwright is required but not installed.");
    console.error("Install with:");
    console.error("  npm install playwright");
    console.error("  npx playwright install chromium");
    throw err;
  }
}

async function clickFirstVisible(page, selectors, timeoutMs = 1500) {
  for (const selector of selectors) {
    try {
      const locator = page.locator(selector).first();
      if ((await locator.count()) > 0 && (await locator.isVisible({ timeout: timeoutMs }))) {
        await locator.click({ timeout: timeoutMs });
        return selector;
      }
    } catch {
      // Try next selector.
    }
  }
  return "";
}

async function clickButtonByText(page, regexList, timeoutMs = 2500) {
  for (const rx of regexList) {
    try {
      const locator = page.getByRole("button", { name: rx }).first();
      if ((await locator.count()) > 0 && (await locator.isVisible({ timeout: timeoutMs }))) {
        await locator.click({ timeout: timeoutMs });
        return rx.toString();
      }
    } catch {
      // Continue fallback.
    }
  }
  return "";
}

async function fillEmail(page, email) {
  const selectors = [
    "input[type='email']",
    "input[name*='email' i]",
    "input[id*='email' i]",
    "input[autocomplete='email']",
  ];

  for (const selector of selectors) {
    try {
      const inputEl = page.locator(selector).first();
      if ((await inputEl.count()) > 0 && (await inputEl.isVisible({ timeout: 1200 }))) {
        await inputEl.fill(email);
        return selector;
      }
    } catch {
      // Continue fallback.
    }
  }
  return "";
}

async function submitEmailStep(page) {
  const clickedByText = await clickButtonByText(page, [
    /continue/i,
    /send code/i,
    /verify/i,
    /next/i,
    /sign up/i,
    /register/i,
    /log in/i,
    /submit/i,
    /继续|发送|下一步|注册|登录/,
  ]);
  if (clickedByText) return clickedByText;

  return clickFirstVisible(page, [
    "form button[type='submit']",
    "button[type='submit']",
  ]);
}

async function detectOtpInputs(page) {
  const selectors = [
    "input[autocomplete='one-time-code']",
    "input[name*='otp' i]",
    "input[name*='code' i]",
    "input[id*='otp' i]",
    "input[id*='code' i]",
    "input[inputmode='numeric']",
  ];

  for (const selector of selectors) {
    const loc = page.locator(selector);
    if ((await loc.count()) > 0) return selector;
  }
  return "";
}

async function fillOtp(page, code) {
  const normalized = String(code).replace(/\s+/g, "");
  const oneField = page.locator(
    "input[autocomplete='one-time-code'],input[name*='otp' i],input[name*='code' i],input[id*='otp' i],input[id*='code' i]"
  );

  if ((await oneField.count()) > 0) {
    const first = oneField.first();
    await first.fill(normalized);
    return "single-field";
  }

  const multi = page.locator(
    "input[maxlength='1'],input[data-testid*='otp' i],input[aria-label*='digit' i]"
  );
  const count = await multi.count();
  if (count >= 4) {
    const chars = normalized.split("");
    for (let i = 0; i < Math.min(chars.length, count); i += 1) {
      await multi.nth(i).fill(chars[i]);
    }
    return "multi-field";
  }

  return "";
}

async function askCodeInteractively() {
  const rl = readline.createInterface({ input, output });
  try {
    const answer = await rl.question("请输入邮箱验证码（OTP）后回车: ");
    return answer.trim();
  } finally {
    rl.close();
  }
}

async function ensureOutPath(outPath) {
  const abs = path.resolve(outPath);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  return abs;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    help();
    return;
  }

  if (!args.email) {
    console.error("Missing required argument: --email");
    process.exitCode = 1;
    return;
  }

  const report = {
    startedAt: new Date().toISOString(),
    targetUrl: args.url,
    email: args.email,
    steps: [],
    status: "running",
    finalUrl: "",
    error: "",
  };

  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch({ headless: !args.headful });
  const contextOptions = {};
  if (args.storageState) contextOptions.storageState = path.resolve(args.storageState);
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  page.setDefaultTimeout(args.timeoutMs);

  try {
    await page.goto(args.url, { waitUntil: "domcontentloaded", timeout: args.timeoutMs });
    await page.waitForTimeout(1200);
    report.steps.push("opened-site");

    await clickFirstVisible(page, [
      "button:has-text('Accept')",
      "button:has-text('I Agree')",
      "button:has-text('同意')",
    ]);

    const authTrigger = await clickButtonByText(page, [
      /connect wallet/i,
      /log in/i,
      /login/i,
      /sign up/i,
      /register/i,
      /create account/i,
      /continue/i,
      /连接钱包|登录|注册/,
    ]);
    if (authTrigger) {
      report.steps.push(`clicked-auth-trigger:${authTrigger}`);
      await page.waitForTimeout(1200);
    } else {
      report.steps.push("auth-trigger-not-found");
    }

    const emailAuthTrigger =
      (await clickButtonByText(page, [
        /continue with email/i,
        /sign in with email/i,
        /use email/i,
        /^email$/i,
        /邮箱|电子邮箱|邮件/,
      ])) ||
      (await clickFirstVisible(page, [
        "[data-testid*='email' i]",
        "button[aria-label*='email' i]",
      ]));
    if (emailAuthTrigger) {
      report.steps.push(`clicked-email-auth:${emailAuthTrigger}`);
      await page.waitForTimeout(600);
    } else {
      report.steps.push("email-auth-trigger-not-found");
    }

    const emailSelector = await fillEmail(page, args.email);
    if (!emailSelector) {
      throw new Error("Could not find email input field.");
    }
    report.steps.push(`filled-email:${emailSelector}`);

    const submitEmail = await submitEmailStep(page);
    if (submitEmail) {
      report.steps.push(`submitted-email-step:${submitEmail}`);
    } else {
      report.steps.push("email-submit-button-not-found");
    }

    await page.waitForTimeout(1800);
    const otpSelector = await detectOtpInputs(page);
    if (otpSelector) {
      report.steps.push(`otp-detected:${otpSelector}`);
      let code = args.code;
      if (!code) {
        code = await askCodeInteractively();
      }
      if (code) {
        const mode = await fillOtp(page, code);
        report.steps.push(`otp-filled:${mode || "unknown-input-shape"}`);
        await submitEmailStep(page);
      } else {
        report.steps.push("otp-missing");
      }
    } else {
      report.steps.push("otp-not-detected");
    }

    await page.waitForTimeout(2500);
    report.finalUrl = page.url();
    report.status = "completed";
  } catch (err) {
    report.status = "failed";
    report.error = err?.message || String(err);
    try {
      const shotPath = path.resolve("./medoxie-signup-error.png");
      await page.screenshot({ path: shotPath, fullPage: true });
      report.steps.push(`screenshot:${shotPath}`);
    } catch {
      // Ignore screenshot failure.
    }
    throw err;
  } finally {
    const outPath = await ensureOutPath(args.out);
    report.finishedAt = new Date().toISOString();
    await fs.writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    await context.close();
    await browser.close();
    console.log(`Run report written to ${outPath}`);
  }
}

main().catch((err) => {
  console.error(err?.stack || String(err));
  process.exitCode = 1;
});
