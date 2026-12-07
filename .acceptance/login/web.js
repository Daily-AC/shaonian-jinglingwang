// Automated Proof login snippet for web end (non-live test server).
// Reads optional test credentials from environment variables without hardcoding secrets.

await goto('/');

// If cached session already landed inside the world stage, nothing to do.
const worldStage = page.locator('[data-screen="world"], canvas').first();
const startBtn = page.getByRole('button', { name: '开始游戏' });

if (await startBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
  await click(startBtn, '点击开始游戏进入登录界面');
}

const user = process.env.SNJLW_TEST_USER;
const pass = process.env.SNJLW_TEST_PASS;

// Fill auth inputs if present (M4 server-backed LoginScreen or legacy LoginScreen).
const accountInput = page.locator('input[name="identifier"], input[name="username"], input[placeholder*="账号"]').first();
const passwordInput = page.locator('input[type="password"]').first();

if (user && pass && (await accountInput.isVisible({ timeout: 1500 }).catch(() => false))) {
  await fill(accountInput, user, '输入测试账号');
  if (await passwordInput.isVisible().catch(() => false)) {
    await fill(passwordInput, pass, '输入测试密码');
  }
}

const registerTab = page.getByRole('button', { name: /注册新账号|注册账号/ }).first();
const loginBtn = page.getByRole('button', { name: /登录游戏|立即登录|进入冒险/ }).first();

if (await loginBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
  await click(loginBtn, '提交登录或进入槽位');
} else if (await registerTab.isVisible({ timeout: 1000 }).catch(() => false)) {
  await click(registerTab, '切换到注册或生成测试账号');
}

const quickEnter = page.getByRole('button', { name: '快速进入' });
if (await quickEnter.isVisible({ timeout: 2500 }).catch(() => false)) {
  await click(quickEnter, '选择 0001 源深镇快速进入');
}

// Complete fresh trainer registration if landed on StarterSelectScreen.
const signBtn = page.getByRole('button', { name: /签署并继续|确认登记|下一步/ }).first();
if (await signBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
  await click(signBtn, '签署训练师登记表');
  const confirmStarter = page.getByRole('button', { name: /就决定是你了|确认伙伴|开始冒险/ }).first();
  if (await confirmStarter.isVisible({ timeout: 2500 }).catch(() => false)) {
    await click(confirmStarter, '确认初始伙伴进入源深镇');
  }
}

await worldStage.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
