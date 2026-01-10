import { test, expect } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

test.use({ baseURL: 'http://localhost:3000' });

test('Debug Paperboy ROM - Simple Boot Test', async ({ page }) => {
  await page.goto('/');
  
  // Wait for page to be ready
  await page.waitForLoadState('networkidle');
  
  // Wait a moment for emulator to initialize
  await page.waitForTimeout(500);
  
  // Load Paperboy ROM via UI
  const romPath = path.join(process.cwd(), 'roms/Paperboy (E) [!].sms');
  const romBuffer = fs.readFileSync(romPath);
  
  console.log(`\n=== Paperboy Boot Test ===`);
  console.log(`ROM size: ${romBuffer.length} bytes`);
  console.log(`First 16 bytes: ${Array.from(romBuffer.slice(0, 16))
    .map(b => '0x' + b.toString(16).padStart(2, '0'))
    .join(', ')}`);
  
  // Find file input and upload
  const romInput = page.locator('#rom-input');
  await romInput.setInputFiles({
    name: 'paperboy.sms',
    mimeType: 'application/octet-stream',
    buffer: romBuffer,
  });
  
  // Wait for ROM to be loaded
  await page.waitForTimeout(1000);
  
  // Check emulator status
  const isRomLoaded = await page.evaluate(() => {
    const emulator = (window as any).emulator;
    return {
      loaded: emulator?.isRomLoaded,
      running: emulator?.isRunning,
      paused: emulator?.isPaused,
    };
  });
  
  console.log('\nEmulator Status after ROM load:', isRomLoaded);
  
  // Get initial memory
  const memoryBefore = await page.evaluate(() => {
    const emulator = (window as any).emulator;
    const mem = emulator?.internalMemory;
    if (!mem) return null;
    return Array.from(mem.slice(0, 32))
      .map((b: number) => '0x' + b.toString(16).padStart(2, '0'))
      .join(', ');
  });
  
  console.log('Memory at 0x0000:', memoryBefore);
  
  // Get CPU state before starting
  const cpuBefore = await page.evaluate(() => {
    const z80 = (window as any).emulator?.z80;
    return {
      pc: z80?.getProgramCounter?.(),
      halted: z80?.isHalted?.(),
      sp: z80?.getStackPointer?.(),
    };
  });
  
  console.log('CPU State Before Start:', cpuBefore);
  
  // Start emulation
  const startBtn = page.locator('button:has-text("Start")');
  const btnVisible = await startBtn.isVisible().catch(() => false);
  
  if (btnVisible) {
    await startBtn.click();
    console.log('Clicked Start button');
  } else {
    console.log('No visible Start button found');
  }
  
  // Wait for a few frames
  await page.waitForTimeout(2000);
  
  // Get CPU state after running
  const cpuAfter = await page.evaluate(() => {
    const z80 = (window as any).emulator?.z80;
    return {
      pc: z80?.getProgramCounter?.(),
      halted: z80?.isHalted?.(),
      sp: z80?.getStackPointer?.(),
    };
  });
  
  console.log('CPU State After 2 seconds:', cpuAfter);
  
  // Get emulator frame count
  const frameCount = await page.evaluate(() => {
    return (window as any).frameCount ?? 0;
  });
  
  console.log(`Frames rendered: ${frameCount}`);
  
  // Check for console messages
  const consoleLogs: string[] = [];
  page.on('console', msg => {
    consoleLogs.push(`[${msg.type()}] ${msg.text()}`);
  });
  
  // Get recent console messages
  await page.waitForTimeout(100);
  
  console.log('\n=== Analysis ===');
  if (cpuAfter?.pc && cpuAfter.pc > 0) {
    console.log(`✓ CPU has advanced from PC=0 to PC=${cpuAfter.pc}`);
  } else if (cpuAfter?.pc === 0) {
    console.log(`✗ CPU stuck at PC=0`);
  } else {
    console.log(`? Could not determine PC`);
  }
  
  if (cpuAfter?.halted) {
    console.log(`⚠ CPU is HALTED (waiting for interrupt?)`);
  } else if (cpuAfter?.halted === false) {
    console.log(`✓ CPU is running (not halted)`);
  }
  
  if (frameCount > 0) {
    console.log(`✓ Graphics frame being rendered`);
  } else {
    console.log(`✗ No frames rendered`);
  }
});
