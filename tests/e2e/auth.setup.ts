import { mkdirSync } from "node:fs";
import path from "node:path";
import { test as setup } from "@playwright/test";
import {
  authFile,
  e2eAccounts,
  login,
  type E2eRole,
} from "./support";

const accounts = e2eAccounts();
const roles: E2eRole[] = ["student", "teacher", "admin"];

// Authenticate each seeded role once so read-mostly specs do not burn through
// the production login rate-limit budget (10 per email / 20 per IP per window).
for (const role of roles) {
  setup(`authenticate ${role}`, async ({ page }) => {
    await login(page, accounts[role]);
    const file = authFile(role);
    mkdirSync(path.dirname(file), { recursive: true });
    await page.context().storageState({ path: file });
  });
}
