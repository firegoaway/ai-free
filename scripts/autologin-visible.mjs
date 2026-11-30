// Видимый (headless=0) автологин ОДНОГО аккаунта — чтобы Baxia punish-окно
// можно было решить через computer_use, если выползет.
import { autoLoginQwenAccount } from "../src/providers/qwen/auto-login.mjs";
import { loadAccounts } from "../src/providers/qwen/account-store.mjs";

const targetId = process.argv[2] || "acc_1790702167522";
const account = loadAccounts().find((a) => a.id === targetId);
if (!account) { console.error("аккаунт не найден:", targetId); process.exit(1); }
console.log("Видимый автологин:", targetId, account.label);
try {
  await autoLoginQwenAccount(account, { headless: false });
  console.log("SUCCESS");
  process.exit(0);
} catch (err) {
  console.error("FAIL:", err.message);
  process.exit(2);
}
