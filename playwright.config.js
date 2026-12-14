import { defineConfig } from '@playwright/test';
export default defineConfig({ workers:1, testDir:'./test/ui', use:{baseURL:'http://127.0.0.1:4319',headless:true,launchOptions:process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {}}, webServer:{command:'node src/server.js --port 4319 --ephemeral',url:'http://127.0.0.1:4319',reuseExistingServer:false}, reporter:'list' });
