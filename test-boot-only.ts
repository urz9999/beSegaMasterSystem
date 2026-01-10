import { test } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

test.use({ baseURL: 'http://localhost:3000', headless: false });

test('Load Paperboy and check boot', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(500);
  
  const romPath = path.join(process.cwd(), 'roms/Paperboy (E) [!].sms');
  const romBuffer = fs.readFileSync(romPath);
  
  const romInput = page.locator('#rom-input');
  await romInput.setInputFiles({
    name: 'paperboy.sms',
    mimeType: 'application/octet-stream',
    buffer: romBuffer,
  });
  
  await page.waitForTimeout(500);
  
  // Try to find and click Start button
  const buttons = await page.locator('button').all();
  for (const btn of buttons) {
    const text = await btn.textContent();
    if (text && text.includes('Start')) {
      await btn.click();
      console.log('Clicked Start button');
      break;
    }
  }
  
  // Wait for a few seconds
  await page.waitForTimeout(3000);
  
  // Check if any frames rendered
  const frameCount = await page.evaluate(() => (window as any).frameCount || 0);
  console.log(`Frames rendered: ${frameCount}`);
  
  if (frameCount > 0) {
    console.log('✓ Game is running - frames are being rendered!');
  } else {
    console.log('✗ No frames rendered yet');
  }
});
