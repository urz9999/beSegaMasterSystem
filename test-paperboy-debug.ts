import { test } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

test('Debug Paperboy ROM execution', async ({ page }) => {
  // Navigate to the emulator
  await page.goto('http://localhost:5173');
  
  // Wait for emulator to load
  await page.waitForLoadState('networkidle');

  // Inject debugging code into the page
  await page.addInitScript(() => {
    (window as any).executionLog = [];
    (window as any).instructionCount = 0;
    (window as any).maxInstructions = 1000; // Log first 1000 instructions
  });

  // Hook into Z80 execute method to log instructions
  await page.evaluate(() => {
    const originalConsoleLog = console.log;
    
    // Store original execution logs
    let lastPC = 0;
    let instructionLog: any[] = [];
    
    // We'll capture via page console messages
    (window as any).logInstruction = (pc: number, opcode: number, mnemonic: string) => {
      if ((window as any).instructionCount < (window as any).maxInstructions) {
        instructionLog.push({ pc, opcode, mnemonic });
        (window as any).instructionCount++;
      }
    };
  });

  // Load Paperboy ROM
  const romPath = 'roms/Paperboy (E) [!].sms';
  const romBuffer = fs.readFileSync(path.join(process.cwd(), romPath));
  
  console.log(`Paperboy ROM size: ${romBuffer.length} bytes`);

  // Upload the ROM file
  const fileInput = await page.locator('#rom-input');
  await fileInput.setInputFiles({
    name: 'paperboy.sms',
    mimeType: 'application/octet-stream',
    buffer: romBuffer,
  });

  // Wait for ROM to be loaded and analyzed
  await page.waitForTimeout(500);

  // Check if ROM was loaded
  const romNameElement = await page.locator('#rom-name').textContent();
  console.log(`ROM Name displayed: ${romNameElement}`);

  // Get initial memory state
  const initialMemory = await page.evaluate(() => {
    return (window as any).emulator?.internalMemory?.slice(0, 32).map((b: number) => 
      '0x' + b.toString(16).padStart(2, '0')
    ).join(', ');
  });
  
  console.log(`First 32 bytes of memory: ${initialMemory}`);

  // Start emulation
  const startBtn = await page.locator('#start-btn');
  if (startBtn) {
    await startBtn.click();
  } else {
    console.log('No start button found, checking if emulator auto-starts...');
  }

  // Wait a bit for execution to progress
  await page.waitForTimeout(100);

  // Capture console messages (which may contain debug logs)
  const consoleMessages: any[] = [];
  page.on('console', msg => {
    consoleMessages.push({
      type: msg.type(),
      text: msg.text(),
    });
  });

  // Let it run for a bit more to execute some instructions
  await page.waitForTimeout(500);

  // Get CPU state
  const cpuState = await page.evaluate(() => {
    return (window as any).emulator?.z80?.getRegisterState?.() || {
      error: 'Could not get CPU state'
    };
  });

  console.log('CPU State:', cpuState);

  // Get emulator status
  const status = await page.evaluate(() => {
    return {
      isRunning: (window as any).emulator?.isRunning,
      isPaused: (window as any).emulator?.isPaused,
      isRomLoaded: (window as any).emulator?.isRomLoaded,
      frameCount: (window as any).frameCount,
    };
  });

  console.log('Emulator Status:', status);

  // Get execution log
  const executionLog = await page.evaluate(() => {
    return (window as any).executionLog?.slice(0, 100) || [];
  });

  console.log('Execution Log (first 100):', executionLog);

  // Check for console errors
  const errors = consoleMessages.filter(m => m.type === 'error');
  if (errors.length > 0) {
    console.log('Console Errors:');
    errors.forEach(e => console.log(`  ${e.text}`));
  }

  // Analyze first few instructions
  console.log('\n=== Analysis ===');
  console.log(`Total console messages: ${consoleMessages.length}`);
  console.log(`Error messages: ${errors.length}`);

  // Check if CPU advanced from address 0
  const cpuAdvanced = await page.evaluate(() => {
    const currentPC = (window as any).emulator?.z80?.getProgramCounter?.();
    return currentPC !== undefined ? currentPC > 0 : null;
  });

  if (cpuAdvanced === true) {
    console.log('✓ CPU has advanced from PC=0');
  } else if (cpuAdvanced === false) {
    console.log('✗ CPU still at PC=0 - possible infinite loop or halt');
  } else {
    console.log('? Could not determine CPU state');
  }

  // Get frame callback status
  const frameCallbackStatus = await page.evaluate(() => {
    return (window as any).frameCount || 0;
  });

  console.log(`Frames rendered: ${frameCallbackStatus}`);

  if (frameCallbackStatus === 0) {
    console.log('⚠ No frames have been rendered yet');
  }
});
