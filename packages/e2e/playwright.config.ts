import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  timeout: 120_000,
  retries: 0,
  use: { baseURL: "http://localhost:5173" },
  webServer: [
    { command: "npm run dev -w @inkfall/client --prefix ../..", url: "http://localhost:5173", reuseExistingServer: true, timeout: 60_000 },
    // The game server, for the online tests (the page finds it at ws://localhost:8080/ws in dev).
    { command: "npm run start -w @inkfall/server --prefix ../..", url: "http://localhost:8080/health", reuseExistingServer: true, timeout: 60_000 },
  ],
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
  ],
});
