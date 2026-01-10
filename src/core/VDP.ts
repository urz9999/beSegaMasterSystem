/**
 * VDP (Video Display Processor) - TMS9918A
 * Handles graphics rendering for the Sega Master System
 */

export class VDP {
  // Constants
  public static readonly NUM_RES_HORIZONTAL = 256;
  public static readonly NUM_RES_VERTICAL = 192;
  public static readonly NUM_NTSC_VERTICAL = 262;
  public static readonly NUM_PAL_VERTICAL = 313;
  public static readonly NUM_RES_VERT_MED = 224;
  public static readonly NUM_RES_VERT_HIGH = 240;
  public static readonly MACHINE_CLICKS_PER_SCANLINE = 684;
  
  // Memory
  private VRAM: Uint8Array = new Uint8Array(0x4000);  // 16KB VRAM
  private CRAM: Uint8Array = new Uint8Array(32);      // Color RAM
  private vdpRegisters: Uint8Array = new Uint8Array(16);
  
  // State
  private isPAL: boolean = false;
  private _numScanlines: number = VDP.NUM_NTSC_VERTICAL;
  private _isVBlank: boolean = false;
  private isSecondControlWrite: boolean = false;
  private status: number = 0;
  private controlWord: number = 0;
  private tempWord: number = 0;
  private requestInterrupt: boolean = false;
  private vCounter: number = 0;
  private hCounter: number = 0;
  private vCounterFirst: boolean = true;
  private lineInterrupt: number = 0xFF;
  private vScroll: number = 0;
  private readBuffer: number = 0;
  private width: number = VDP.NUM_RES_HORIZONTAL;
  private height: number = VDP.NUM_RES_VERTICAL;
  private runningCycles: number = 0;
  private refresh: boolean = false;
  private _screenDisabled: boolean = true;
  private debugWriteCount: number = 0;
  
  // Frame buffers for different resolutions
  public screenStandard: Uint8Array = new Uint8Array(VDP.NUM_RES_VERTICAL * VDP.NUM_RES_HORIZONTAL * 3);
  public screenMed: Uint8Array = new Uint8Array(VDP.NUM_RES_VERT_MED * VDP.NUM_RES_HORIZONTAL * 3);
  public screenHigh: Uint8Array = new Uint8Array(VDP.NUM_RES_VERT_HIGH * VDP.NUM_RES_HORIZONTAL * 3);
  
  private vdpRegisterWriteCount: number = 0;
  private cramWriteCount: number = 0;

  constructor() {
    this.reset(false);
  }
  
  public reset(isPAL: boolean): void {
    this.vdpRegisterWriteCount = 0;
    this.VRAM.fill(0);
    this.CRAM.fill(0);
    this.vdpRegisters.fill(0);
    
    // Set default register values to match real Master System defaults
    // These are typical boot values based on Meka and hardware documentation
    this.vdpRegisters[0x0] = 0x66;  // From MEKA: HBlank enabled, etc.
    this.vdpRegisters[0x1] = 0xE2;  // From MEKA: VBlank enabled (bit 5), Screen enabled (bit 6)
    this.vdpRegisters[0x2] = 0xFF;  // name table default to 0x3800
    this.vdpRegisters[0x3] = 0xFF;  // must set all bits
    this.vdpRegisters[0x4] = 0x07;  // bits 2-0 should be set
    this.vdpRegisters[0x5] = 0xFF;  // sprite table default to 0x3F00
    this.vdpRegisters[0xA] = 0x00;  // Line interrupt counter = 0 (every line)
    
    this.requestInterrupt = false;
    this.controlWord = 0;
    this.tempWord = 0;
    this.hCounter = 0;
    this.vCounter = 0;
    this.lineInterrupt = 0x00;  // Match VDP[10]
    this.vScroll = 0;
    this._screenDisabled = false;  // Screen is enabled by default

    this.isPAL = isPAL;
    this.vCounterFirst = true;
    this._numScanlines = isPAL ? VDP.NUM_PAL_VERTICAL : VDP.NUM_NTSC_VERTICAL;
    this.height = VDP.NUM_RES_VERTICAL;
    this.runningCycles = 0;
    this.refresh = false;
    
    this.resetScreen();
  }
  
  private resetScreen(): void {
    const SCREENBLANKCOLOUR = 1;
    
    if (this.height === VDP.NUM_RES_VERTICAL) {
      this.screenStandard.fill(SCREENBLANKCOLOUR);
    } else if (this.height === VDP.NUM_RES_VERT_MED) {
      this.screenMed.fill(SCREENBLANKCOLOUR);
    } else if (this.height === VDP.NUM_RES_VERT_HIGH) {
      this.screenHigh.fill(SCREENBLANKCOLOUR);
    }
  }

  public resetScreenPublic(): void {
    this.resetScreen();
  }
  
  public Update(nextCycle: number): void {
    const hcount = this.hCounter;
    let nextline = false;
    this._isVBlank = false;
    this.refresh = false;
    
    this.runningCycles += nextCycle;
    
    const clockInfo = Math.floor(this.runningCycles);
    const cycles = clockInfo * 2;
    
    // Are we moving off this scanline onto the next?
    if ((hcount + cycles) > VDP.MACHINE_CLICKS_PER_SCANLINE) {
      nextline = true;
    }
    
    this.hCounter = (this.hCounter + cycles) % (VDP.MACHINE_CLICKS_PER_SCANLINE + 1);
    
    if (nextline) {
      const vcount = this.vCounter;
      this.vCounter++;
      
      // End of vertical refresh?
      if (vcount === 255) {
        this.vCounter = 0;
        this.vCounterFirst = true;
        this.refresh = true;
      } else if (this.vCounter === this.getVJump() && this.vCounterFirst) {
        this.vCounterFirst = false;
        this.vCounter = this.getVJumpTo();
      }
      
      // VBlank window: Set status bit 7 when entering vblank (line 192 in 192-line mode)
      if (this.vCounter === this.height) {
        this._isVBlank = true;
        this.status = this.bitSet(this.status, 7);
      }
      
      // V-Blank Interrupt: Fire during the 32-line vblank window if enabled
      // (Similar to Meka: lines 193-224 for 192-line mode)
      if (this.vCounter > this.height && 
          this.vCounter <= this.height + 32) {
        const vblankEnabled = this.isRegBitSet(1, 5);
        // Log on first vblank
        if (this.vCounter === this.height + 1) {
          console.log(`[VBLANK WINDOW OPENED] vCounter=${this.vCounter}, VBlank_ON (Reg1 bit5)=${vblankEnabled}, requestInt=${this.requestInterrupt}, status=0x${this.status.toString(16)}`);
        }
        if (vblankEnabled) {
          this.requestInterrupt = true;
        }
      }
      
      if (this.vCounter >= this.height) {
        if (this.vCounter !== this.height) {
          this.lineInterrupt = this.vdpRegisters[0xA]!;
        }
        this.vScroll = this.vdpRegisters[0x9]!;
        
        const mode = this.getVDPMode();
        if (mode === 11) {
          this.height = VDP.NUM_RES_VERT_MED;
        } else if (mode === 14) {
          this.height = VDP.NUM_RES_VERT_HIGH;
        } else {
          this.height = VDP.NUM_RES_VERTICAL;
        }
      }
      
      // Render scanline if we're in active display period
      if (this.vCounter < this.height) {
        this._screenDisabled = !this.isRegBitSet(1, 6);
        this.render();
      }
      
      // H-Blank/Line Interrupt: Decrement line interrupt counter during active display
      if (this.vCounter < this.height) {
        if (this.lineInterrupt === 0) {
          // Counter reached 0, reload from VDP[10] and trigger interrupt if enabled
          this.lineInterrupt = this.vdpRegisters[0xA]!;
          if (this.isRegBitSet(0, 4)) {
            // HBlank_ON = register 0 bit 4
            this.requestInterrupt = true;
          }
        }
        this.lineInterrupt--;
      }
    }
    
    this.runningCycles -= clockInfo;
  }
  public writeVDPAddress(data: number): void {
    if (this.isSecondControlWrite) {
      this.controlWord = (this.controlWord & 0xFF) | (data << 8);
      this.tempWord = (this.tempWord & 0xFF) | (data << 8);
      this.isSecondControlWrite = false;
      
      const code = this.getCodeRegister();
      switch (code) {
        case 0:
          this.readBuffer = this.VRAM[this.getAddressRegister()]!;
          this.incrementAddress();
          break;
        case 1:
          break;
        case 2:
          this.setRegData();
          break;
        case 3:
          break;
      }
    } else {
      this.tempWord = (this.tempWord & 0xFF00) | data;
      this.isSecondControlWrite = true;
      this.controlWord = (this.controlWord & 0xFF00) | data;
    }
  }
  
  public readDataPort(): number {
    this.isSecondControlWrite = false;
    const res = this.readBuffer;
    
    const code = this.getCodeRegister();
    switch (code) {
      case 0:
      case 1:
        this.readBuffer = this.VRAM[this.getAddressRegister()]!;
        break;
    }
    
    this.incrementAddress();
    return res;
  }
  
  public writeDataPort(data: number): void {
    this.isSecondControlWrite = false;
    const code = this.getCodeRegister();
    const addr = this.getAddressRegister();
    
    switch (code) {
      case 0:
      case 1:
      case 2:
        this.VRAM[addr] = data;
        break;
      case 3:
        this.CRAM[addr & 31] = data;
        break;
    }
    
    this.readBuffer = data;
    this.incrementAddress();
  }
  
  public getStatus(): number {
    const res = this.status;
    const mode = this.getVDPMode();
    
    if (mode === 2) {
      this.status &= 0x2F; // turn off bits 7 and 5
    } else {
      this.status &= 0x1F; // turn off top 3 bits
    }
    
    this.isSecondControlWrite = false;
    this.requestInterrupt = false;
    return res;
  }
  
  public getHCounter(): number {
    return this.hCounter & 0xFF;
  }
  
  public getVCounter(): number {
    return this.vCounter;
  }
  
  public isRequestingInterrupt(): boolean {
    return this.requestInterrupt;
  }
  
  public getHeight(): number {
    return this.height;
  }
  
  public getWidth(): number {
    return this.width;
  }
  
  public getRefresh(): boolean {
    const res = this.refresh;
    this.refresh = false;
    return res;
  }
  
  private getAddressRegister(): number {
    return this.controlWord & 0x3FFF;
  }
  
  private getCodeRegister(): number {
    return (this.controlWord >> 14) & 0x03;
  }
  
  private incrementAddress(): void {
    if (this.getAddressRegister() === 0x3FFF) {
      this.controlWord &= 0xC000;
    } else {
      this.controlWord++;
    }
  }
  
  private setRegData(): void {
    const data = this.controlWord & 0xFF;
    let reg = (this.controlWord >> 8) & 0xF;
    
    if (reg > 11) {
      return;
    }
    
    // Log VDP register writes to compare with MEKA
    if (this.vdpRegisterWriteCount < 50) {
      const mekaBit = (reg === 0 && data !== 0x66) || (reg === 1 && data !== 0xE2);
      const regBit5 = reg === 1 ? (data >> 5) & 1 : '?';
      const regBit4 = reg === 0 ? (data >> 4) & 1 : '?';
      console.log(`VDP Reg[${reg}] = 0x${data.toString(16).padStart(2, '0').toUpperCase()} | %${data.toString(2).padStart(8, '0')} [VBlank=${regBit5}, HBlank=${regBit4}]${mekaBit ? ' [DIFF FROM MEKA]' : ''}`);
      this.vdpRegisterWriteCount++;
    }
    
    this.vdpRegisters[reg] = data;
    
    if (reg === 5) {
      if (this.testBit(this.status, 7) && this.isRegBitSet(1, 5)) {
        this.requestInterrupt = true;
      }
    }
  }
  
  private getVDPMode(): number {
    // Mode is a 4-bit value constructed from register bits
    let res = 0;
    res |= this.bitGetVal(this.vdpRegisters[0x0]!, 2) << 3;
    res |= this.bitGetVal(this.vdpRegisters[0x1]!, 3) << 2;
    res |= this.bitGetVal(this.vdpRegisters[0x0]!, 1) << 1;
    res |= this.bitGetVal(this.vdpRegisters[0x1]!, 4);
    return res;
  }
  
  private isRegBitSet(reg: number, bit: number): boolean {
    return this.testBit(this.vdpRegisters[reg]!, bit);
  }
  
  private testBit(data: number, bit: number): boolean {
    const mask = 1 << bit;
    return (data & mask) !== 0;
  }
  
  private bitSet(data: number, bit: number): number {
    const mask = 1 << bit;
    return data | mask;
  }
  
  private getVJump(): number {
    return this.isPAL ? 0xF3 : 0xDA;
  }
  
  private getVJumpTo(): number {
    if (this.isPAL) {
      if (this.height === VDP.NUM_RES_VERTICAL)
        return 0xBA;
      else if (this.height === VDP.NUM_RES_VERT_MED)
        return 0xC7;
      else
        return 0xC1;
    } else {
      if (this.height === VDP.NUM_RES_VERTICAL)
        return 0xD5;
      else if (this.height === VDP.NUM_RES_VERT_MED)
        return 0xE5;
      else
        return 0xFF; // should never be used
    }
  }

  private getSATBase(): number {
    let reg5 = this.vdpRegisters[0x5]!;
    // bits 7 and 0 are ignored
    reg5 = this.bitReset(reg5, 7);
    reg5 = this.bitReset(reg5, 0);
    return reg5 << 7;
  }

  private getNameBase(): number {
    let reg2 = this.vdpRegisters[0x2]!;
    // bit 0 is ignored and top nibble
    reg2 &= 0xF;
    reg2 = this.bitReset(reg2, 0);

    if (this.height !== VDP.NUM_RES_VERTICAL) {
      // only bits 2 and 3 set name base
      reg2 >>= 2;
      reg2 &= 0x3;

      switch (reg2) {
        case 0: return 0x700;
        case 1: return 0x1700;
        case 2: return 0x2700;
        case 3: return 0x3700;
        default: return 0x700;
      }
    }

    return reg2 << 10;
  }

  private getColourShade(val: number): number {
    switch (val) {
      case 0: return 0;
      case 3: return 255;
      case 1: return 85;
      case 2: return 170;
      default: return 0;
    }
  }

  private writeToScreen(x: number, y: number, red: number, green: number, blue: number): void {
    if (x >= VDP.NUM_RES_HORIZONTAL) return;
    if (y >= this.height) return;

    const offset = (y * VDP.NUM_RES_HORIZONTAL + x) * 3;

    if (this.height === VDP.NUM_RES_VERTICAL) {
      this.screenStandard[offset] = red;
      this.screenStandard[offset + 1] = green;
      this.screenStandard[offset + 2] = blue;
    } else if (this.height === VDP.NUM_RES_VERT_MED) {
      this.screenMed[offset] = red;
      this.screenMed[offset + 1] = green;
      this.screenMed[offset + 2] = blue;
    } else if (this.height === VDP.NUM_RES_VERT_HIGH) {
      this.screenHigh[offset] = red;
      this.screenHigh[offset + 1] = green;
      this.screenHigh[offset + 2] = blue;
    }
  }

  private getScreenPixelColour(x: number, y: number, index: number): number {
    if (x >= VDP.NUM_RES_HORIZONTAL) return 0;
    if (y >= this.height) return 0;

    const offset = (y * VDP.NUM_RES_HORIZONTAL + x) * 3 + index;

    if (this.height === VDP.NUM_RES_VERTICAL) {
      return this.screenStandard[offset]!;
    } else if (this.height === VDP.NUM_RES_VERT_MED) {
      return this.screenMed[offset]!;
    } else {
      return this.screenHigh[offset]!;
    }
  }

  private bitReset(value: number, bit: number): number {
    const mask = ~(1 << bit);
    return value & mask;
  }

  private bitGetVal(value: number, bit: number): number {
    return (value >> bit) & 1;
  }

  private getOldStyleColour(colNum: number): { red: number; green: number; blue: number } {
    switch (colNum) {
      case 0: return { red: 0, green: 0, blue: 0 }; // transparent
      case 1: return { red: 0, green: 0, blue: 0 }; // black
      case 2: return { red: 33, green: 200, blue: 66 }; // medium green
      case 3: return { red: 94, green: 220, blue: 120 }; // light green
      case 4: return { red: 84, green: 85, blue: 237 }; // dark blue
      case 5: return { red: 125, green: 118, blue: 252 }; // light blue
      case 6: return { red: 212, green: 82, blue: 77 }; // dark red
      case 7: return { red: 66, green: 235, blue: 245 }; // cyan
      case 8: return { red: 252, green: 85, blue: 84 }; // medium red
      case 9: return { red: 255, green: 121, blue: 120 }; // light red
      case 0xA: return { red: 212, green: 193, blue: 84 }; // dark yellow
      case 0xB: return { red: 230, green: 206, blue: 84 }; // light yellow
      case 0xC: return { red: 33, green: 176, blue: 59 }; // dark green
      case 0xD: return { red: 201, green: 91, blue: 186 }; // Magenta
      case 0xE: return { red: 204, green: 204, blue: 204 }; // Gray
      case 0xF: return { red: 255, green: 255, blue: 255 }; // White
      default: return { red: 0, green: 0, blue: 0 };
    }
  }

  private render(): void {
    // Check if screen is disabled
    if (this._screenDisabled) {
      return;
    }
    
    const mode = this.getVDPMode();

    // Render sprites before background for collision detection
    if (mode === 2) {
      this.renderSpritesMode2();
      this.renderBackgroundMode2();
    } else {
      this.renderSpritesMode4();
      this.renderBackgroundMode4();
    }
  }

  private renderBackgroundMode2(): void {
    const nameBase = this.getNameBase();
    const reg3 = this.vdpRegisters[0x3]!;
    const reg4 = this.vdpRegisters[0x4]!;

    const pgBase = this.testBit(reg4, 2) ? 0x2000 : 0x0;
    const colBase = this.testBit(reg3, 7) ? 0x2000 : 0x0;

    let colAnd = reg3 & 127;
    colAnd <<= 1;
    colAnd = this.bitSet(colAnd, 0);

    const row = Math.floor(this.vCounter / 8);
    let pgTable = 0;

    if (row > 7) {
      if (row > 15) {
        if (this.testBit(reg4, 1)) pgTable = 2;
      } else {
        if (this.testBit(reg4, 0)) pgTable = 1;
      }
    }

    let pgOffset = 0;
    if (pgTable === 1) pgOffset = 256 * 8;
    else if (pgTable === 2) pgOffset = 256 * 2 * 8;

    const line = this.vCounter % 8;
    const SCREENBLANKCOLOUR = 1;

    for (let column = 0; column < 32; column++) {
      const nameBaseCopy = nameBase + (row * 32 + column);
      const pattern = this.VRAM[nameBaseCopy]!;
      let pgAddress = pgBase + pattern * 8;
      pgAddress += pgOffset;
      pgAddress += line;

      const pixelLine = this.VRAM[pgAddress]!;
      const colIndex = pattern & colAnd;
      const colour = this.VRAM[colBase + colIndex * 8 + pgOffset + line]!;
      const fore = colour >> 4;
      const back = colour & 0xF;

      let invert = 7;
      for (let x = 0; x < 8; x++, invert--) {
        const colNum = this.testBit(pixelLine, invert) ? fore : back;

        if (colNum === 0) continue;

        const { red, green, blue } = this.getOldStyleColour(colNum);
        const xpos = column * 8 + x;

        if (this.getScreenPixelColour(xpos, this.vCounter, 0) !== SCREENBLANKCOLOUR)
          continue;

        if (xpos >= VDP.NUM_RES_HORIZONTAL) continue;

        this.writeToScreen(xpos, this.vCounter, red, green, blue);
      }
    }
  }

  private renderBackgroundMode4(): void {
    const nameBase = this.getNameBase();
    const vCounter = this.vCounter;
    const vScroll = this.vScroll;
    const hScroll = this.vdpRegisters[0x8]!;

    const vStartingRow = vScroll >> 3;
    const vFineScroll = vScroll & 0x7;
    let hStartingCol = hScroll >> 3;
    const hFineScroll = hScroll & 0x7;

    const limitVScroll = this.isRegBitSet(0, 7);
    const limitHScroll = this.isRegBitSet(0, 6);

    let row = vCounter;
    row = Math.floor(row / 8);

    const maskFirstColumn = this.isRegBitSet(0, 5);
    const SCREENBLANKCOLOUR = 1;

    // draw all 32 columns
    for (let column = 0; column < 32; column++) {
      // draw all 8 pixels in the column
      let invert = 7;
      for (let x = 0; x < 8; x++, invert--) {
        const xpixel = x;

        const allowhscroll = (row > 1) || !limitHScroll;

        let i = x;
        i += column * 8;

        let xpos = i;

        if (allowhscroll) {
          xpos = hStartingCol;
          xpos *= 8;
          xpos += xpixel + hFineScroll;
          xpos = xpos % this.width;
        }

        const allowvscroll = !((xpos / 8 > 23) && limitVScroll);

        let vrow = row;

        if (allowvscroll) {
          vrow += vStartingRow;

          const bumpRow = vCounter % 8;
          if (bumpRow + vFineScroll > 7)
            vrow++;

          const mod = (this.height === VDP.NUM_RES_VERTICAL) ? 28 : 32;
          vrow = vrow % mod;
        }

        const col = column;

        let nameBaseOffset = nameBase;
        nameBaseOffset += vrow * 64;
        nameBaseOffset += col * 2;

        let tileData = (this.VRAM[nameBaseOffset + 1]! << 8) | this.VRAM[nameBaseOffset]!;

        let hiPriority = this.testBit(tileData, 12);
        let useSpritePalette = this.testBit(tileData, 11);
        const vertFlip = this.testBit(tileData, 10);
        const horzFlip = this.testBit(tileData, 9);
        let tileDefinition = tileData & 0x1FF;

        let offset = vCounter;

        if (allowvscroll)
          offset += vScroll;

        offset = offset % 8;

        if (vertFlip) {
          offset *= -1;
          offset += 7;
        }

        tileDefinition *= 32;
        tileDefinition += 4 * offset;

        const data1 = this.VRAM[tileDefinition]!;
        const data2 = this.VRAM[tileDefinition + 1]!;
        const data3 = this.VRAM[tileDefinition + 2]!;
        const data4 = this.VRAM[tileDefinition + 3]!;

        let colourbit = invert;
        if (horzFlip) {
          colourbit = x;
        }

        let palette = 0;
        let bit = this.bitGetVal(data4, colourbit);
        palette = bit << 3;
        bit = this.bitGetVal(data3, colourbit);
        palette |= bit << 2;
        bit = this.bitGetVal(data2, colourbit);
        palette |= bit << 1;
        bit = this.bitGetVal(data1, colourbit);
        palette |= bit;

        let masking = false;

        if (xpos < 8 && maskFirstColumn) {
          masking = true;
          palette = this.vdpRegisters[0x7]! & 15;
          useSpritePalette = true;
        }

        // a tile can only have a high priority if it isnt palette 0
        if (palette === 0)
          hiPriority = false;

        if (useSpritePalette)
          palette += 16;

        let colour = this.CRAM[palette]!;

        const red = colour & 0x3;
        colour >>= 2;
        const green = colour & 0x3;
        colour >>= 2;
        const blue = colour & 0x3;

        // a sprite is drawn here so lets not overwrite it :)
        if (!masking && !hiPriority && this.getScreenPixelColour(xpos, this.vCounter, 0) !== SCREENBLANKCOLOUR)
          continue;

        if (xpos >= VDP.NUM_RES_HORIZONTAL)
          continue;

        this.writeToScreen(xpos, vCounter, this.getColourShade(red), this.getColourShade(green), this.getColourShade(blue));
      }
      hStartingCol = (hStartingCol + 1) % 32;
    }
  }

  private renderSpritesMode2(): void {
    const satbase = this.getSATBase();
    let sgtable = this.vdpRegisters[0x6]! & 7;
    sgtable <<= 11;

    const size = this.isRegBitSet(1, 1) ? 16 : 8;
    // const isZoomed = this.isRegBitSet(1, 0); // Zooming not used in Mode 2

    let spriteCount = 0;

    for (let sprite = 0; sprite < 32; sprite++) {
      const location = satbase + sprite * 4;
      let y = this.VRAM[location]!;

      if (y === 0xD0) {
        if (!this.testBit(this.status, 6)) {
          this.status &= 0xE0;
          this.status |= sprite;
        }
        return;
      }

      if (y > 0xD0) {
        y -= 0x100;
      }

      y++;

      if (this.vCounter >= y && this.vCounter < y + size) {
        let x = this.VRAM[location + 1]!;
        const pattern = this.VRAM[location + 2]!;
        let colour = this.VRAM[location + 3]!;
        const ec = this.testBit(colour, 7);

        if (ec) {
          x -= 32;
        }

        colour &= 0xF;

        if (colour === 0) continue;

        spriteCount++;

        if (spriteCount > 4) {
          this.setMode2IllegalSprites(sprite);
          return;
        } else {
          this.status = this.bitReset(this.status, 6);
        }

        const line = this.vCounter - y;

        if (size === 8) {
          this.drawMode2Sprite(sgtable + pattern * 8, x, line, colour);
        } else {
          const address = sgtable + (pattern & 252) * 8;
          this.drawMode2Sprite(address, x, line, colour);
          this.drawMode2Sprite(address, x + 8, line + 16, colour);
        }
      }
    }

    this.status &= 0xE0;
    this.status |= 31;
  }

  private renderSpritesMode4(): void {
    const vCounter = this.vCounter;
    let spriteCount = 0;
    const satbase = this.getSATBase();

    let is8x16 = false;
    // const isZoomed = false; // Zooming not fully implemented
    let size = 8;

    const shiftX = this.isRegBitSet(0, 3);
    const useSecondPattern = this.isRegBitSet(6, 2);

    if (this.isRegBitSet(1, 1)) {
      is8x16 = true;
      size = 16;
    }

    if (this.isRegBitSet(1, 0)) {
      size = 16;
    }

    const SCREENBLANKCOLOUR = 1;

    for (let sprite = 0; sprite < 64; sprite++) {
      let y = this.VRAM[satbase + sprite]!;

      if (this.height === VDP.NUM_RES_VERTICAL && y === 0xD0) break;

      if (y > 0xD0) {
        y -= 0x100;
      }

      y++;

      if (vCounter >= y && vCounter < y + size) {
        spriteCount++;
        let x = this.VRAM[satbase + 128 + sprite * 2]!;
        let tileNumber = this.VRAM[satbase + 129 + sprite * 2]!;

        if (spriteCount > 8) {
          this.setSpriteOverflow();
          break;
        }

        if (shiftX) x -= 8;

        if (useSecondPattern) tileNumber += 256;

        if (is8x16) {
          if (y < vCounter + 9) tileNumber = this.bitReset(tileNumber, 0);
        }

        let startAddress = tileNumber * 32;
        startAddress += 4 * (vCounter - y);

        const data1 = this.VRAM[startAddress]!;
        const data2 = this.VRAM[startAddress + 1]!;
        const data3 = this.VRAM[startAddress + 2]!;
        const data4 = this.VRAM[startAddress + 3]!;

        for (let i = 0, col = 7; i < 8; i++, col--) {
          if (x + i >= VDP.NUM_RES_HORIZONTAL) {
            continue;
          }

          if (this.getScreenPixelColour(x + i, vCounter, 0) !== SCREENBLANKCOLOUR) {
            this.setSpriteCollision();
            continue;
          }

          let palette = 0;
          let bit = this.bitGetVal(data4, col);
          palette = bit << 3;
          bit = this.bitGetVal(data3, col);
          palette |= bit << 2;
          bit = this.bitGetVal(data2, col);
          palette |= bit << 1;
          bit = this.bitGetVal(data1, col);
          palette |= bit;

          if (palette === 0) continue;

          let colour = this.CRAM[palette + 16]!;

          const red = colour & 0x3;
          colour >>= 2;
          const green = colour & 0x3;
          colour >>= 2;
          const blue = colour & 0x3;

          this.writeToScreen(x + i, vCounter, this.getColourShade(red), this.getColourShade(green), this.getColourShade(blue));
        }
      }
    }
  }

  private drawMode2Sprite(address: number, x: number, line: number, colour: number): void {
    const { red, green, blue } = this.getOldStyleColour(colour);
    const SCREENBLANKCOLOUR = 1;
    let invert = 7;

    for (let i = 0; i < 8; i++, invert--) {
      const drawLine = this.VRAM[address + line]!;
      const xpos = x + i;

      if (this.getScreenPixelColour(xpos, this.vCounter, 0) !== SCREENBLANKCOLOUR) {
        this.status = this.bitSet(this.status, 5);
        continue;
      }

      if (!this.testBit(drawLine, invert)) continue;

      this.writeToScreen(xpos, this.vCounter, red, green, blue);
    }
  }

  private setMode2IllegalSprites(sprite: number): void {
    this.status = this.bitSet(this.status, 6);
    this.status &= 0xE0;
    this.status |= sprite;
  }

  private setSpriteOverflow(): void {
    this.status = this.bitSet(this.status, 6);
  }

  private setSpriteCollision(): void {
    this.status = this.bitSet(this.status, 5);
  }

  public getState(): any {
    return {
      VRAM: Array.from(this.VRAM),
      CRAM: Array.from(this.CRAM),
      vdpRegisters: Array.from(this.vdpRegisters),
      status: this.status,
      controlWord: this.controlWord,
      tempWord: this.tempWord,
      requestInterrupt: this.requestInterrupt,
      vCounter: this.vCounter,
      hCounter: this.hCounter,
      lineInterrupt: this.lineInterrupt,
      vScroll: this.vScroll,
      readBuffer: this.readBuffer,
      runningCycles: this.runningCycles,
      refresh: this.refresh,
      isSecondControlWrite: this.isSecondControlWrite,
      vCounterFirst: this.vCounterFirst,
    };
  }

  public setState(state: any): void {
    this.VRAM.set(new Uint8Array(state.VRAM));
    this.CRAM.set(new Uint8Array(state.CRAM));
    this.vdpRegisters.set(new Uint8Array(state.vdpRegisters));
    this.status = state.status;
    this.controlWord = state.controlWord;
    this.tempWord = state.tempWord;
    this.requestInterrupt = state.requestInterrupt;
    this.vCounter = state.vCounter;
    this.hCounter = state.hCounter;
    this.lineInterrupt = state.lineInterrupt;
    this.vScroll = state.vScroll;
    this.readBuffer = state.readBuffer;
    this.runningCycles = state.runningCycles;
    this.refresh = state.refresh;
    this.isSecondControlWrite = state.isSecondControlWrite;
    this.vCounterFirst = state.vCounterFirst;
  }
}