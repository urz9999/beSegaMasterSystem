/**
 * Sega Master System Emulator
 * 
 * Main emulator class that orchestrates all components:
 * - Z80 CPU
 * - Memory (with ROM banking)
 * - VDP (Video Display Processor)
 * - PSG (Programmable Sound Generator)
 * - Input (Controller)
 */

import { Z80 } from './Z80';
import { VDP } from './VDP';
import { PSG } from './PSG';
import { Input } from './Input';
import { RomExtensions } from './RomExtensions';

export class Emulator {
  private z80: Z80;
  private vdp: VDP;
  private psg: PSG;
  private _input: Input;

  public isRunning: boolean = false;
  public isPaused: boolean = false;
  public isRomLoaded: boolean = false;
  private frameCount: number = 0;
  private mapperWriteCount: number = 0;
  private port3FReadCount: number = 0;

  // Timing Constants
  // seconds per frame (default to 1/60). This will be updated when a ROM is loaded
  private ONESIXTY = 1.0 / 60.0;
  private MACHINE_CLICKS_PER_FRAME = 10738580.0 * this.ONESIXTY;
  private fps: number = 60;
  private isPAL: boolean = false;
  private debugBootROM: boolean = false;

  // Rom Variables
  private internalMemory: Uint8Array = new Uint8Array(0x10000); // 64KB
  private gameMemory: Uint8Array = new Uint8Array(0x100000); // 1MB
  private isCodeMasters: boolean = false;
  private oneMegCartridge: boolean = false;
  private ramBank: Uint8Array[] = [new Uint8Array(0x4000), new Uint8Array(0x4000)];
  private currentRam: number = -1;
  private firstBankPage: number = 0;
  private secondBankPage: number = 1;
  private thirdBankPage: number = 2;
  private keyboardPort1: number = 0xFF;
  private keyboardPort2: number = 0xFF;
  private cyclesThisUpdate: number = 0;
  private frameCallback?: (screen: Uint8Array, width: number, height: number) => void;
  private animationFrameId: number = 0;
  private lastFrameTime: number = 0;
  // FPS measurement
  private lastFpsTime: number = 0;
  private framesSinceLastFps: number = 0;
  private measuredFps: number = 0;
  
  constructor() {
    this.z80 = new Z80();
    this.vdp = new VDP();
    this.psg = new PSG();
    this._input = new Input();
    
    // Set Z80 memory callbacks
    this.z80.setMemoryCallbacks(
      (addr) => this.readMemory(addr),
      (addr, data) => this.writeMemory(addr, data),
      (addr) => this.readIOMemory(addr),
      (addr, data) => this.writeIOMemory(addr, data)
    );
    
    // Update input ports periodically
    setInterval(() => {
      this.keyboardPort1 = this._input.getPort1();
      this.keyboardPort2 = this._input.getPort2();
    }, 16); // Update ~60 times per second
  }
  
  /**
   * Load a ROM into memory
   */
  public loadROM(romData: Uint8Array): void {
    console.log(`Loading ROM: ${romData.length} bytes`);

    // Clear memory buffers
    this.internalMemory.fill(0);
    this.gameMemory.fill(0);

    // Get the file size
    let endPos = romData.length % 0x4000;

    let dataOffset = 0;

    // Check if we need to strip off the header
    if (endPos === 512 || endPos === 64) {
      // Skip the header
      dataOffset = endPos;
    }

    // Copy ROM data to game memory (skip header if present)
    const romSize = Math.min(romData.length - dataOffset, 0x100000);
    this.gameMemory.set(romData.subarray(dataOffset, dataOffset + romSize), 0);

    this.oneMegCartridge = (romSize > 0x80000);

    // Copy the first 3 pages from cartridge memory to internal memory (0xC000 bytes = 48KB)
    this.internalMemory.set(this.gameMemory.subarray(0x0, 0xC000), 0x0);

    // Set initial banking registers (official Sega docs)
    this.internalMemory[0xFFFE] = 0x01;
    this.internalMemory[0xFFFF] = 0x02;

    this.firstBankPage = 0;
    this.secondBankPage = 1;
    this.thirdBankPage = 2;

    // Analyze ROM for special features and mapper type
    const romInfo = RomExtensions.analyzeROM(romData);
    console.log('ROM Analysis:', {
      size: romInfo.romSize,
      mapper: romInfo.mapper,
      region: romInfo.region,
      hasSRAM: romInfo.hasSRAM
    });

    // Detect region and set FPS
    this.isPAL = romInfo.region === 'pal';
    this.fps = this.isPAL ? 50 : 60;

    // Update seconds-per-frame and machine clicks per frame to match region
    this.ONESIXTY = 1.0 / this.fps;
    this.MACHINE_CLICKS_PER_FRAME = 10738580.0 * this.ONESIXTY;

    // Reset VDP with region setting
    this.vdp.reset(this.isPAL);
    
    // Detect CodeMasters mapper
    this.isCodeMasters = romInfo.mapper === 'codemasters';
    
    // CodeMasters games are initialized with banks 0,1,0 in slots 0,1,2
    if (this.isCodeMasters) {
      this.doMemPageCM(0x0, 0);
      this.doMemPageCM(0x4000, 1);
      this.doMemPageCM(0x8000, 0);
    }

    this.isRomLoaded = true;
    this.frameCount = 0;
    this.mapperWriteCount = 0;
    this.port3FReadCount = 0;
    console.log(`ROM loaded: ${romSize} bytes, CodeMasters: ${this.isCodeMasters}, PAL: ${this.isPAL}`);
    
    // Debug: Check first few bytes of memory
    const firstBytes = Array.from(this.internalMemory.slice(0, 16))
      .map(b => b.toString(16).padStart(2, '0').toUpperCase())
      .join(' ');
    console.log('First 16 bytes at 0x0000:', firstBytes);
  }
  
  /**
   * Reset the emulator
   */
  public reset(): void {
    this.internalMemory.fill(0);
    this.gameMemory.fill(0);
    this.ramBank[0]!.fill(0);
    this.ramBank[1]!.fill(0);
    
    this.keyboardPort1 = 0xFF;
    this.keyboardPort2 = 0xFF;
    this.cyclesThisUpdate = 0;
    this.oneMegCartridge = false;
    this.currentRam = -1;
    this.firstBankPage = 0;
    this.secondBankPage = 1;
    this.thirdBankPage = 2;
    
    // Reset all components
    this.z80.reset();
    this.vdp.reset(false); // false for NTSC
    this.psg.reset();
    
    this.isRunning = false;
    this.isPaused = false;
  }
  
  /**
   * Start emulation
   */
  public start(): void {
    if (!this.isRomLoaded) {
      console.error("No ROM loaded. Please load a ROM before starting the emulator.");
      return;
    }
    
    console.log('Starting emulation...');
    
    // Initialize audio on first start
    this.psg.initAudio();
    
    this.isRunning = true;
    this.isPaused = false;
    console.log('Entering main loop...');
    this.mainLoop();
  }
  
  /**
   * Stop emulation
   */
  public stop(): void {
    this.isRunning = false;
    this.isPaused = false;
    if (this.animationFrameId) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = 0;
    }
    this.lastFrameTime = 0;
  }
  
  /**
   * Pause/unpause emulation
   */
  public togglePause(): void {
    this.isPaused = !this.isPaused;
  }

  /**
   * Enable boot ROM debugging (logs first 50 instructions)
   */
  public enableBootDebug(enable: boolean): void {
    this.debugBootROM = enable;
    (this.z80 as any).debugBootROM = enable;
    (this.z80 as any).instructionCount = 0;
    if (enable) {
      console.log('Boot debug enabled - will log first 50 Z80 instructions');
    }
  }

  
  /**
   * Save emulator state
   */
  public saveState(): any {
    return {
      // Memory
      internalMemory: Array.from(this.internalMemory),
      ramBank0: Array.from(this.ramBank[0]!),
      ramBank1: Array.from(this.ramBank[1]!),
      // Banking state
      currentRam: this.currentRam,
      firstBankPage: this.firstBankPage,
      secondBankPage: this.secondBankPage,
      thirdBankPage: this.thirdBankPage,
      // Input
      keyboardPort1: this.keyboardPort1,
      keyboardPort2: this.keyboardPort2,
      // ROM info
      isCodeMasters: this.isCodeMasters,
      oneMegCartridge: this.oneMegCartridge,
      cyclesThisUpdate: this.cyclesThisUpdate,
      // Component states
      z80State: this.z80.getState(),
      vdpState: this.vdp.getState(),
      psgState: this.psg.getState(),
    };
  }
  
  /**
   * Load emulator state
   */
  public loadState(state: any): void {
    if (!this.isRomLoaded) {
      throw new Error('Cannot load state without ROM loaded');
    }

    // Restore memory
    this.internalMemory.set(new Uint8Array(state.internalMemory));
    this.ramBank[0]!.set(new Uint8Array(state.ramBank0));
    this.ramBank[1]!.set(new Uint8Array(state.ramBank1));
    // Restore banking
    this.currentRam = state.currentRam;
    this.firstBankPage = state.firstBankPage;
    this.secondBankPage = state.secondBankPage;
    this.thirdBankPage = state.thirdBankPage;
    // Restore input
    this.keyboardPort1 = state.keyboardPort1;
    this.keyboardPort2 = state.keyboardPort2;
    // Restore cycles
    this.cyclesThisUpdate = state.cyclesThisUpdate;
    // Restore component states
    if (state.z80State) this.z80.setState(state.z80State);
    if (state.vdpState) this.vdp.setState(state.vdpState);
    if (state.psgState) this.psg.setState(state.psgState);
  }

  private mainLoop(): void {
    if (!this.isRunning) {
      return;
    }

    const now = performance.now() / 1000; // seconds

    if (this.lastFrameTime === 0) {
      this.lastFrameTime = now;
    }

    // compute elapsed and accumulate
    let elapsed = now - this.lastFrameTime;
    this.lastFrameTime = now;

    if (this.isPaused) {
      // still schedule next animation frame but don't process logic
      this.animationFrameId = requestAnimationFrame(() => this.mainLoop());
      return;
    }

    // Clamp elapsed to avoid spiral of death after tab switches or pauses
    const maxElapsed = this.ONESIXTY * 5; // allow up to 5 frames of catchup
    if (elapsed > maxElapsed) elapsed = maxElapsed;

    // Accumulate time and run fixed-step frames
    if (!('frameAccumulator' in this)) {
      (this as any).frameAccumulator = 0;
    }
    (this as any).frameAccumulator += elapsed;

    const maxFramesPerTick = 5; // safety cap
    let framesProcessed = 0;
    while ((this as any).frameAccumulator >= this.ONESIXTY && framesProcessed < maxFramesPerTick) {
      (this as any).frameAccumulator -= this.ONESIXTY;
      this.drawFrame();
      framesProcessed++;
    }

    // Schedule next frame
    this.animationFrameId = requestAnimationFrame(() => this.mainLoop());
  }

  private drawFrame() : void {
    this.cyclesThisUpdate = 0;
    this.vdp.resetScreenPublic();
    
    let instructionCount = 0;
    let lastPC = 0;
    let pcRepeatCount = 0;
    let hangLogged = false;
    const maxInstructions = 500000; // Increased safety limit for slow boot games
    
    // Run until VDP signals frame is complete
    while (!this.vdp.getRefresh()) {
      instructionCount++;
      
      // Detect if PC is stuck in infinite loop (only log once per frame)
      const currentPC = this.z80.getProgramCounter();
      if (currentPC === lastPC) {
        pcRepeatCount++;
        if (pcRepeatCount > 10000 && this.debugBootROM && !hangLogged) {
          console.warn(`[HANG] PC stuck at 0x${currentPC.toString(16).padStart(4, '0').toUpperCase()} - likely infinite loop or waiting for interrupt`);
          hangLogged = true;  // Only log once per frame
        }
      } else {
        pcRepeatCount = 0;
        lastPC = currentPC;
      }
      
      if (instructionCount > maxInstructions) {
        console.error(`Frame exceeded ${maxInstructions} instructions! Game may be stuck at PC=0x${currentPC.toString(16).padStart(4, '0').toUpperCase()}`);
        break;
      }
      
      let cycles = 0;
      
      if (this.z80.isHalted()) {
        cycles = 4;
      } else {
        cycles = this.z80.ExecuteNextInst();
      }
      
      // Handle Interrupts
      this.handleInterrupts();
      
      // Convert from clock cycles to machine cycles
      // Note: Using * 2 instead of * 3 as per C++ comment for timing
      cycles *= 2;
      
      this.cyclesThisUpdate += cycles;
      
      // VDP clock is half the machine clock
      const vdpCycles = cycles / 2.0;
      this.vdp.Update(vdpCycles);
      
      // Sound cycles - divide by 3 (CPU_CYCLES_TO_MACHINE_CLICKS constant from C++)
      // This is different from VDP clock!
      const soundCycles = cycles / 3.0;
      this.psg.Update(soundCycles);
    }
    
    // Call frame callback with VDP screen data
    if (this.frameCallback) {
      const height = this.vdp.getHeight();
      const width = this.vdp.getWidth();
      
      // Get the appropriate screen buffer based on height
      let screen: Uint8Array;
      if (height === VDP.NUM_RES_VERT_MED) {
        screen = this.vdp.screenMed;
      } else if (height === VDP.NUM_RES_VERT_HIGH) {
        screen = this.vdp.screenHigh;
      } else {
        screen = this.vdp.screenStandard;
      }
      
      // Analyze screen buffer for Wonder Boy III debugging
      if (this.frameCount === 60 || this.frameCount === 120 || this.frameCount === 180) {
        let nonZeroPixels = 0;
        let uniqueColors = new Set<number>();
        for (let i = 0; i < screen.length; i++) {
          if (screen[i] !== 0) nonZeroPixels++;
          uniqueColors.add(screen[i]!);
        }
        console.log(`Frame ${this.frameCount} analysis: ${nonZeroPixels} non-zero pixels, ${uniqueColors.size} unique colors, colors: [${Array.from(uniqueColors).join(',')}]`);
      }
      this.frameCount++;
      // FPS measurement
      const now = performance.now() / 1000;
      if (this.lastFpsTime === 0) this.lastFpsTime = now;
      this.framesSinceLastFps++;
      if (now - this.lastFpsTime >= 1.0) {
        this.measuredFps = (this.framesSinceLastFps) / (now - this.lastFpsTime);
        this.framesSinceLastFps = 0;
        this.lastFpsTime = now;
      }
      
      this.frameCallback(screen, width, height);
    }
    
    // Play audio buffer
    this.psg.playBuffer();
  }

  private handleInterrupts(): void {
    // Check NMI (Non-Maskable Interrupt)
    if (this.z80.getNMI() && !this.z80.getNMIServicing()) {
      this.z80.increaseRRegPublic();
      this.z80.setNMIServicing(true);
      this.z80.setNMI(false);
      this.z80.setIFF1(false);
      this.z80.setHalted(false);
      this.z80.pushWordOntoStack(this.z80.getProgramCounter());
      this.z80.setProgramCounter(0x66);
    }
    
    // Check VDP interrupt (maskable)
    if (this.vdp.isRequestingInterrupt()) {
      this.z80.increaseRRegPublic();
      
      const iff1 = this.z80.getIFF1();
      const intMode = this.z80.getInterruptMode();
      const halted = this.z80.isHalted();
      
      if (this.debugBootROM && this.frameCount < 5) {
        console.log(`[INTERRUPT] VDP IRQ asserted: IFF1=${iff1}, IM=${intMode}, Halted=${halted}`);
      }
      
      if (iff1 && intMode === 1) {
        this.z80.setHalted(false);
        this.z80.pushWordOntoStack(this.z80.getProgramCounter());
        this.z80.setProgramCounter(0x38);
        this.z80.setIFF1(false);
        this.z80.setIFF2(false);
        if (this.debugBootROM && this.frameCount < 5) {
          console.log(`[INTERRUPT] Interrupt serviced! PC -> 0x38`);
        }
      }
    }
  }

  public writeMemory(address: number, data: number): void {
    // handle the codemasters memory mapping
    if (this.isCodeMasters) {
      if (address === 0x0 || address === 0x4000 || address === 0x8000) {
        this.doMemPageCM(address, data);
      }
    }

    // cant write to rom
    if (address < 0x8000) {
      return;
    }

    // allow writing here if a ram bank is mapped into slot 3
    else if (address < 0xC000) {
      if (this.currentRam > -1) {
        this.ramBank[this.currentRam]![address - 0x8000] = data;
        return;
      } else {
        // this is rom so lets return
        return;
      }
    }

    // it looks ok to write to memory
    this.internalMemory[address] = data;

    // handle standard memory paging
    if (address >= 0xFFFC) {
      if (!this.isCodeMasters) {
        this.doMemPage(address, data);
      }
    }

    // handle mirroring
    if (address >= 0xC000 && address < 0xDFFC) {
      this.internalMemory[address + 0x2000] = data;
    }
    if (address >= 0xE000) {
      this.internalMemory[address - 0x2000] = data;
    }
  }

  private doMemPage(address: number, data: number): void {
    const page = this.oneMegCartridge ? data & 0x3F : data & 0x1F;

    if (this.debugBootROM) {
      console.log(`[MAPPER] Write 0x${data.toString(16).padStart(2, '0')} to 0x${address.toString(16).padStart(4, '0')} (page=${page})`);
    }

    switch (address) {
      case 0xFFFC: {
        // check for slot 2 ram banking
        if (this.testBit(data, 3)) {
          // which of the two ram banks are we swapping in?
          this.currentRam = this.testBit(data, 2) ? 1 : 0;
        } else {
          this.currentRam = -1;
        }
        break;
      }

      case 0xFFFD:
        this.firstBankPage = page;
        break;

      case 0xFFFE:
        this.secondBankPage = page;
        if (this.debugBootROM) console.log(`[MAPPER] 0xFFFE set to 0x${page.toString(16).padStart(2, '0')} (secondBankPage)`);
        break;

      case 0xFFFF: {
        // only allow rom banking in slot 2 if ram is not mapped there!
        if (!this.testBit(this.internalMemory[0xFFFC]!, 3)) {
          this.thirdBankPage = page;
          if (this.debugBootROM) console.log(`[MAPPER] 0xFFFF set to 0x${page.toString(16).padStart(2, '0')} (thirdBankPage)`);
        }
        break;
      }
    }
  }

  private doMemPageCM(address: number, data: number): void {
    let page = data & 0x7F; // reset bit 7
    page = page & 0xBF; // reset bit 6
    page = page & 0xDF; // reset bit 5
    
    switch (address) {
      case 0x0:
        this.firstBankPage = page;
        break;
      
      case 0x4000:
        this.secondBankPage = page;
        break;
      
      case 0x8000:
        this.thirdBankPage = page;
        break;
    }
  }

  private testBit(data: number, bit: number): boolean {
    const mask = 1 << bit;
    return (data & mask) !== 0;
  }

  public readIOMemory(address: number): number {
    // Port 0x3F returns region/hardware information
    // Bit 7: Always 1
    // Bit 6: Region (0 = Japanese, 1 = Export)
    // Bit 5: Always 1  
    // Bits 0-4: Input (usually 1s)
    if (address === 0x3F) {
      // Export SMS: 0xE0 (11100000) = Export region
      // Japanese SMS: 0xA0 (10100000) = Japanese region
      const value = 0xE0 | (this.keyboardPort1 & 0x0F); // Export region + input bits
      return value;
    }
    
    // FM Sound Unit ports (YM2413)
    // Port 0xF0: Register select
    // Port 0xF1: Data write  
    // Port 0xF2: Detection port
    // Return 0xFF to indicate FM sound is NOT present
    if (address === 0xF0 || address === 0xF1 || address === 0xF2) {
      return 0xFF; // FM not present - use PSG instead
    }
    
    if (address < 0x40) {
      return 0xFF;
    }

    if (address >= 0x40 && address <= 0x7F) {
      // even addresses are v counter, odd are h counter
      if ((address % 2) === 0) {
        return this.vdp.getVCounter();
      }
      return 0; // h counter
    }

    if (address >= 0x80 && address <= 0xBF) {
      // Even locations are data port, odd locations are control port.
      if ((address % 2) === 0) {
        return this.vdp.readDataPort();
      }
      return this.vdp.getStatus();
    }

    switch (address) {
      case 0xBE: return this.vdp.readDataPort();
      case 0xBF: return this.vdp.getStatus();
      case 0xBD: return this.vdp.getStatus(); // mirror of 0xBF
      case 0x7F: return this.vdp.getHCounter();
      case 0x7E: return this.vdp.getVCounter();
      case 0xDC: return this.keyboardPort1;
      case 0xC0: return this.keyboardPort1; // mirror of 0xDC
      case 0xDD: return this.keyboardPort2;
      case 0xC1: return this.keyboardPort2; // mirror of 0xDD
      default: return 0xFF;
    }
  }

  public writeIOMemory(address: number, data: number): void {
    // FM Sound Unit ports - ignore writes since we don't emulate FM
    if (address === 0xF0 || address === 0xF1 || address === 0xF2) {
      return; // Ignore FM writes
    }
    
    if (address < 0x40) {
      return;
    }

    if (address >= 0x40 && address < 0x80) {
      // sound
      this.psg.writeData(this.cyclesThisUpdate, data);
      return;
    }

    switch (address) {
      case 0xBE:
        this.vdp.writeDataPort(data);
        break;
      case 0xBF:
      case 0xBD:
        this.vdp.writeVDPAddress(data);
        break;
    }
  }

  public setKeyPressed(player: number, key: number): void {
    const port = player === 1 ? this.keyboardPort1 : this.keyboardPort2;
    const mask = 1 << key;
    if (player === 1) {
      this.keyboardPort1 = port & ~mask;
    } else {
      this.keyboardPort2 = port & ~mask;
    }
  }

  public setKeyReleased(player: number, key: number): void {
    const port = player === 1 ? this.keyboardPort1 : this.keyboardPort2;
    const mask = 1 << key;
    if (player === 1) {
      this.keyboardPort1 = port | mask;
    } else {
      this.keyboardPort2 = port | mask;
    }
  }

  public resetButton(): void {
    this.z80.triggerNMI();
    this.setKeyPressed(2, 4);
  }

  public getVDP(): VDP {
    return this.vdp;
  }

  public getPSG(): PSG {
    return this.psg;
  }

  private isCodeMastersCartridge(): boolean {
    let checksum = (this.internalMemory[0x7fe7]! << 8) & 0xFFFF;
    checksum |= this.internalMemory[0x7fe6]!;

    if (checksum === 0x0) {
      return false;
    }

    const compute = (0x10000 - checksum) & 0xFFFF;

    let answer = (this.internalMemory[0x7fe9]! << 8) & 0xFFFF;
    answer |= this.internalMemory[0x7fe8]!;

    return compute === answer;
  }

  public readMemory(address: number): number {
    let addr = address;

    // read from mirror 0xDFFC-0xDFFF not the memory map registers
    if (addr >= 0xFFFC) {
      addr -= 0x2000;
    }

    // the fixed memory address in slot 0
    else if (!this.isCodeMasters && (addr < 0x400)) {
      return this.internalMemory[addr] ?? 0;
    }
    // slot 0 ($0000-$3FFF)
    else if (addr < 0x4000) {
      // convert address to correct page address
      let bankaddr = addr + (0x4000 * this.firstBankPage);
      return this.gameMemory[bankaddr] ?? 0;
    }
    // slot 1 ($4000-$7FFF)
    else if (addr < 0x8000) {
      // convert address to correct page address
      let bankaddr = addr + (0x4000 * this.secondBankPage);
      // remove offset
      bankaddr -= 0x4000;
      return this.gameMemory[bankaddr] ?? 0;
    }
    // slot 2 ($8000-$BFFF)
    else if (addr < 0xC000) {
      // is ram banking mapped in this slot?
      if (this.currentRam > -1) {
        return this.ramBank[this.currentRam]![addr - 0x8000] ?? 0; // 0x8000 offset
      } else {
        // convert address to correct page address
        let bankaddr = addr + (0x4000 * this.thirdBankPage);
        // remove offset
        bankaddr -= 0x8000;
        return this.gameMemory[bankaddr] ?? 0;
      }
    }

    return this.internalMemory[addr] ?? 0;
  }

  public getFPS(): number {
    // Return measured FPS when available, otherwise return target FPS
    return this.measuredFps > 0 ? this.measuredFps : this.fps;
  }

  public setFrameCallback(callback: (screen: Uint8Array, width: number, height: number) => void): void {
    this.frameCallback = callback;
  }

}
