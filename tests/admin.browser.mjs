// Run against the actual isolated Web and Core processes started by the catalog admin acceptance runner.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const origin = new URL(process.env.ADMIN_WEB_URL);
assert.equal(origin.protocol, "http:");
assert.equal(origin.hostname, "127.0.0.1");
const evidence = process.env.ADMIN_FIXTURE;
assert(evidence);
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const browser = await chromium.launch({ headless: true });
const pageErrors = [];
const consoleErrors = [];
const appRequestFailures = [];

async function newContext(options = {}) {
  const context = await browser.newContext(options);
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    return (url.hostname === "127.0.0.1" || url.protocol === "blob:") ? route.continue() : route.abort();
  });
  return context;
}

async function signIn(page, username) {
  await page.goto(new URL("/admin", origin).href);
  await page.waitForURL("**/login?**");
  await page.getByLabel("用户名").fill(username);
  await page.getByLabel("密码", { exact: true }).fill("LocalFixture-Only-818");
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await page.waitForURL("**/admin");
}

try {
  const regularContext = await newContext();
  const regular = await regularContext.newPage();
  await signIn(regular, "fixture_regular");
  await regular.getByRole("alert").filter({ hasText: "当前账号无权执行此操作" }).or(
    regular.getByRole("alert").filter({ hasText: "当前账号没有管理员权限" }),
  ).waitFor();
  assert.equal(await regular.getByRole("navigation", { name: "管理模块" }).count(), 0);
  await regularContext.close();

  const desktop = await newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await desktop.newPage();
  page.on("pageerror", error => pageErrors.push(error.message));
  page.on("console", message => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("requestfailed", request => {
    const url = new URL(request.url());
    if (url.hostname === "127.0.0.1" && request.failure()?.errorText !== "net::ERR_ABORTED") {
      appRequestFailures.push(url.pathname);
    }
  });
  await signIn(page, "fixture_owner");
  await page.getByRole("heading", { name: "管理员控制端" }).waitFor();
  assert.match(await page.title(), /管理员控制端/);
  await page.getByRole("heading", { name: "账号管理" }).waitFor();
  await page.getByLabel("用户名或邮箱").fill("fixture_regular");
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  const regularRow = page.getByRole("row").filter({ hasText: "fixture_regular@example.test" });
  const disableLogin = regularRow.getByRole("button", { name: "禁止登录", exact: true });
  await disableLogin.click();
  const accountDialog = page.getByRole("dialog", { name: "确认禁止登录" });
  await accountDialog.waitFor();
  assert(await accountDialog.getByRole("button", { name: "取消", exact: true }).evaluate(button => button === document.activeElement));
  await page.screenshot({ path: join(evidence, "account-confirmation.png") });
  await page.keyboard.press("Escape");
  await accountDialog.waitFor({ state: "hidden" });
  assert(await disableLogin.evaluate(button => button === document.activeElement));
  await regularRow.getByText("可登录", { exact: true }).waitFor();
  await disableLogin.click();
  await accountDialog.getByRole("button", { name: "确认禁止登录", exact: true }).click();
  await regularRow.getByText("已禁止", { exact: true }).waitFor();
  await regularRow.getByRole("button", { name: "恢复登录", exact: true }).click();
  await page.getByRole("button", { name: "确认恢复登录", exact: true }).click();
  await regularRow.getByText("可登录", { exact: true }).waitFor();
  await page.getByRole("button", { name: "清除", exact: true }).click();
  await page.getByRole("row").filter({ hasText: "fixture_owner@example.test" }).waitFor();
  assert.equal(await page.locator(".topbar").count(), 0);
  assert((await page.getByRole("region", { name: "账号列表" }).boundingBox()).y < 260);
  await page.screenshot({ path: join(evidence, "accounts-desktop.png") });

  await page.getByRole("button", { name: "国画导入", exact: true }).click();
  const previous = page.getByRole("row").filter({ hasText: "合成 500 幅" });
  await previous.getByRole("button", { name: "打开", exact: true }).click();
  await page.getByRole("heading", { name: "发布回执", exact: true }).waitFor();
  await page.getByText("已提交 495 幅", { exact: true }).waitFor();
  await page.getByText("已提交 5 幅", { exact: true }).waitFor();
  await page.getByRole("button", { name: "返回导入任务", exact: true }).click();

  await page.getByRole("button", { name: "新建导入", exact: true }).click();
  await page.getByLabel("批次名称", { exact: true }).fill("浏览器操作核验");
  await page.getByLabel("资料来源", { exact: true }).fill("独立浏览器样本");
  await page.getByLabel("图片授权说明", { exact: true }).fill("合成资料");
  await page.getByRole("button", { name: "创建导入任务", exact: true }).click();
  await page.getByLabel("Excel 工作簿", { exact: true }).setInputFiles(join(evidence, "browser-workbook.xlsx"));
  await page.getByLabel("JPEG、PNG 图片或 ZIP", { exact: true }).setInputFiles(join(evidence, "browser-initial.zip"));
  await page.getByRole("button", { name: "上传所选资料", exact: true }).click();
  await page.getByText("已收到 2 张图片", { exact: true }).waitFor();
  await page.getByText("已为你预填", { exact: true }).waitFor();
  await page.getByRole("button", { name: "调整映射", exact: true }).click();
  await page.getByLabel("表头结束行", { exact: true }).waitFor();
  await page.getByRole("button", { name: "收起映射", exact: true }).click();
  await page.getByRole("button", { name: "采用预填并核对", exact: true }).click();
  const reviewHeading = page.getByRole("heading", { name: "核对与发布" });
  await reviewHeading.waitFor();
  await page.waitForFunction(() => document.activeElement?.id === "admin-review-heading");
  const readyFilter = count => page.getByRole("button", { name: "可发布 " + count, exact: true, pressed: true });
  await readyFilter(2).waitFor();
  const reviewRows = page.getByRole("region", { name: "画作核对列表" });
  assert.equal(await reviewRows.getByText("合成画作 0003").count(), 0);
  await page.getByRole("button", { name: "待处理 1", exact: true }).click();
  await reviewRows.getByText("合成画作 0003", { exact: true }).waitFor();
  await page.getByRole("button", { name: "可发布 2", exact: true }).click();
  await page.getByRole("searchbox", { name: "搜索作品或行号" }).fill("0001");
  await reviewRows.getByRole("rowheader").first().waitFor();
  assert.equal(await reviewRows.getByRole("rowheader").count(), 1);
  await page.getByRole("searchbox", { name: "搜索作品或行号" }).clear();
  assert.equal(await reviewRows.getByRole("rowheader").count(), 2);
  await page.getByRole("button", { name: "核对图片", exact: true }).first().click();
  await page.getByRole("img", { name: "山水 同名", exact: true }).waitFor();
  assert(await page.getByRole("img", { name: "山水 同名", exact: true }).evaluate(img => img.decode().then(() => img.naturalWidth > 0)));
  await page.getByRole("button", { name: "关闭核对", exact: true }).click();
  await page.getByRole("button", { name: "选择可发布作品", exact: true }).click();
  const publishButton = page.getByRole("button", { name: "发布所选 2 幅", exact: true });
  assert(await publishButton.evaluate(button => getComputedStyle(button.parentElement).position === "sticky"));
  await page.screenshot({ path: join(evidence, "review-desktop.png") });
  await publishButton.click();
  await page.getByRole("button", { name: "确认发布", exact: true }).click();
  await page.getByText("已提交 2 幅", { exact: true }).waitFor();
  await page.reload();
  await page.getByText("已提交 2 幅", { exact: true }).waitFor();
  await page.getByRole("button", { name: "补充资料", exact: true }).click();
  await page.getByLabel("JPEG、PNG 图片或 ZIP", { exact: true }).setInputFiles(join(evidence, "browser-followup.zip"));
  await page.getByRole("button", { name: "上传所选资料", exact: true }).click();
  await readyFilter(1).waitFor();
  await page.getByRole("button", { name: "选择可发布作品", exact: true }).click();
  await page.getByRole("button", { name: "发布所选 1 幅", exact: true }).click();
  await page.getByRole("button", { name: "确认发布", exact: true }).click();
  await page.getByText("已提交 1 幅", { exact: true }).waitFor();
  const receiptDate = await page.getByRole("listitem").filter({ hasText: "已提交 1 幅" }).locator("time").getAttribute("datetime");
  assert(new Date(receiptDate).getUTCFullYear() >= 2026);

  const draft = page.url();
  const mobile = await newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    storageState: await desktop.storageState() });
  const phone = await mobile.newPage();
  phone.on("pageerror", error => pageErrors.push(error.message));
  await phone.goto(draft);
  await phone.getByRole("heading", { name: "浏览器操作核验", exact: true }).waitFor();
  await phone.getByRole("region", { name: "画作核对列表" }).waitFor();
  const geometry = await phone.getByRole("region", { name: "画作核对列表" }).evaluate(region => ({
    viewport: innerWidth, document: document.documentElement.scrollWidth, table: region.scrollWidth, wrapper: region.clientWidth,
  }));
  assert(geometry.document <= geometry.viewport + 1, JSON.stringify(geometry));
  assert(geometry.table <= geometry.wrapper + 1, JSON.stringify(geometry));
  await phone.screenshot({ path: join(evidence, "imports-mobile.png"), fullPage: true });
  await phone.getByRole("button", { name: "账号管理", exact: true }).click();
  const phoneAccounts = phone.getByRole("region", { name: "账号列表" });
  await phoneAccounts.waitFor();
  assert(await phoneAccounts.evaluate(region => region.scrollWidth <= region.clientWidth + 1));
  await phone.screenshot({ path: join(evidence, "accounts-mobile.png") });
  const phoneRow = phoneAccounts.getByRole("row").filter({ hasText: "fixture_regular@example.test" });
  await phoneRow.getByRole("button", { name: "禁止登录", exact: true }).click();
  const phoneDialog = phone.getByRole("dialog", { name: "确认禁止登录" });
  await phoneDialog.getByRole("button", { name: "取消" }).click();
  await phoneDialog.waitFor({ state: "hidden" });
  await mobile.close();

  await page.getByRole("button", { name: "操作记录", exact: true }).click();
  await page.getByRole("row").filter({ hasText: "发布国画" }).first().getByText("发布 1 幅", { exact: true }).waitFor();
  await page.reload();
  await page.getByRole("heading", { name: "操作记录", exact: true }).waitFor();
  await page.getByRole("button", { name: "国画导入", exact: true }).click();
  await page.getByRole("heading", { name: "浏览器操作核验", exact: true }).waitFor();
  assert.deepEqual(pageErrors, []);
  assert.deepEqual(appRequestFailures, []);
  assert.deepEqual(consoleErrors.filter(message => !message.startsWith("Failed to load resource: net::ERR_FAILED")), []);
  await writeFile(join(evidence, "browser-result.json"),
    JSON.stringify({ status: "PASS", browserPlugin: "unavailable", runner: "Playwright Chromium", desktop: 1440, mobile: 390, anonymousRedirect: true, memberDenied: true,
      accounts: "search, clear, cancel, disable and restore", actualUpload: "combined upload, prefilled mapping, review filters, preview and 2 + 1 publication", geometry, pageErrors, consoleErrors }, null, 2) + "\n");
} finally {
  await browser.close();
}
