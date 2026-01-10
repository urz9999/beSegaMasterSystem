/**
 * Z80 CPU Emulator
 * Implements the Z80 microprocessor used in the Sega Master System
 */

// Z80 Register structure
interface Z80Register {
  reg: number;  // 16-bit value
  hi: number;   // high byte
  lo: number;   // low byte
}

// Z80 CPU Flags
const FLAG_C = 0;  // Carry
const FLAG_N = 1;  // Add/Subtract
const FLAG_PV = 2; // Parity/Overflow
const FLAG_H = 4;  // Half Carry
const FLAG_Z = 6;  // Zero
const FLAG_S = 7;  // Sign

export class Z80 {
  // Registers
  private registerAF: Z80Register;
  private registerBC: Z80Register;
  private registerDE: Z80Register;
  private registerHL: Z80Register;
  private registerAFPrime: Z80Register;
  private registerBCPrime: Z80Register;
  private registerDEPrime: Z80Register;
  private registerHLPrime: Z80Register;
  private registerIX: Z80Register;
  private registerIY: Z80Register;
  private registerI: number;
  private registerR: number;
  private stackPointer: Z80Register;
  private programCounter: number;
  private _programCounterStart: number;
  private opcodeCycle: number;
  
  // Interrupt flags
  private halted: boolean;
  private IFF1: boolean;
  private IFF2: boolean;
  private interruptMode: number;
  private _NMI: boolean;
  private NMIServicing: boolean;
  private EIPending: boolean;
  
  // Memory access callbacks
  private readMemory: (address: number) => number;
  private writeMemory: (address: number, data: number) => void;
  private readIOMemory: (address: number) => number;
  private writeIOMemory: (address: number, data: number) => void;
  
  // Lookup tables
  private daaTable: number[];
  private zspTable: number[];
  
  constructor() {
    // Initialize registers
    this.registerAF = this.createRegister(0);
    this.registerBC = this.createRegister(0);
    this.registerDE = this.createRegister(0);
    this.registerHL = this.createRegister(0);
    this.registerAFPrime = this.createRegister(0);
    this.registerBCPrime = this.createRegister(0);
    this.registerDEPrime = this.createRegister(0);
    this.registerHLPrime = this.createRegister(0);
    this.registerIX = this.createRegister(0);
    this.registerIY = this.createRegister(0);
    this.stackPointer = this.createRegister(0xDFF0);
    this.registerI = 0;
    this.registerR = 0;
    this.programCounter = 0;
    this._programCounterStart = 0;
    this.opcodeCycle = 0;
    this.halted = false;
    this.IFF1 = false;
    this.IFF2 = false;
    this.interruptMode = 1;
    this._NMI = false;
    this.NMIServicing = false;
    this.EIPending = false;
    
    // Default memory callbacks (will be set by emulator)
    this.readMemory = () => 0;
    this.writeMemory = () => {};
    this.readIOMemory = () => 0xFF;
    this.writeIOMemory = () => {};
    
    // Initialize lookup tables
    this.zspTable = new Array(256);
    this.daaTable = new Array(0x800);
    this.initDAATable();
  }
  
  private initDAATable(): void {
    // Initialize Z/S/P table
    for (let i = 0; i < 256; i++) {
      const zFlag = (i === 0) ? 0x40 : 0;
      const sFlag = i & 0x80;
      let vFlag = 0x04;
      for (let v = 128; v !== 0; v >>= 1) {
        if (i & v) vFlag ^= 0x04;
      }
      this.zspTable[i] = zFlag | sFlag | vFlag;
    }
    
    // Initialize DAA table
    for (let x = 0; x < 0x800; x++) {
      const nf = (x & 0x400) !== 0;
      const hf = (x & 0x200) !== 0;
      const cf = (x & 0x100) !== 0;
      const a = x & 0xFF;
      const hi = Math.floor(a / 16);
      const lo = a & 15;
      let diff: number;
      
      if (cf) {
        diff = ((lo <= 9) && !hf) ? 0x60 : 0x66;
      } else {
        if (lo >= 10) {
          diff = (hi <= 8) ? 0x06 : 0x66;
        } else {
          if (hi >= 10) {
            diff = hf ? 0x66 : 0x60;
          } else {
            diff = hf ? 0x06 : 0x00;
          }
        }
      }
      
      const res_a = (nf ? a - diff : a + diff) & 0xFF;
      let res_f = (this.zspTable[res_a] || 0) | (nf ? 0x02 : 0);
      if (cf || ((lo <= 9) ? (hi >= 10) : (hi >= 9))) {
        res_f |= 0x01;
      }
      if (nf ? (hf && (lo <= 5)) : (lo >= 10)) {
        res_f |= 0x10;
      }
      this.daaTable[x] = (res_a << 8) + res_f;
    }
  }
  
  private createRegister(value: number): Z80Register {
    return {
      get reg() { return value; },
      set reg(v: number) { value = v & 0xFFFF; },
      get hi() { return (value >> 8) & 0xFF; },
      set hi(v: number) { value = (value & 0x00FF) | ((v & 0xFF) << 8); },
      get lo() { return value & 0xFF; },
      set lo(v: number) { value = (value & 0xFF00) | (v & 0xFF); }
    };
  }
  
  public reset(): void {
    this.registerAF.reg = 0;
    this.registerBC.reg = 0;
    this.registerDE.reg = 0;
    this.registerHL.reg = 0;
    this.registerAFPrime.reg = 0;
    this.registerBCPrime.reg = 0;
    this.registerDEPrime.reg = 0;
    this.registerHLPrime.reg = 0;
    this.registerIX.reg = 0;
    this.registerIY.reg = 0;
    this.registerI = 0;
    this.registerR = 0;
    this.programCounter = 0;
    this.stackPointer.reg = 0xDFF0;
    this.opcodeCycle = 0;
    this.IFF1 = false;
    this.IFF2 = false;
    this.halted = false;
    this.interruptMode = 1;
    this._NMI = false;
    this.NMIServicing = false;
    this.EIPending = false;
  }
  
  public setMemoryCallbacks(
    read: (address: number) => number,
    write: (address: number, data: number) => void,
    readIO: (address: number) => number,
    writeIO: (address: number, data: number) => void
  ): void {
    this.readMemory = read;
    this.writeMemory = write;
    this.readIOMemory = readIO;
    this.writeIOMemory = writeIO;
  }
  
  public ExecuteNextInst(): number {
    this.opcodeCycle = 0;
    
    if (this.halted) {
      this.opcodeCycle = 4;
      return this.opcodeCycle;
    }
    
    const opcode = this.readMemory(this.programCounter);
    this._programCounterStart = this.programCounter;
    this.programCounter = (this.programCounter + 1) & 0xFFFF;
    
    // DEBUG: Log first few instructions for ROM analysis
    if ((this as any).debugBootROM && (this as any).instructionCount < 50) {
      (this as any).instructionCount++;
      const pcStr = this._programCounterStart.toString(16).padStart(4, '0').toUpperCase();
      const opcodeStr = opcode.toString(16).padStart(2, '0').toUpperCase();
      console.log(`[${(this as any).instructionCount}] PC=0x${pcStr} Opcode=0x${opcodeStr} AF=${this.registerAF.reg.toString(16).padStart(4, '0')} BC=${this.registerBC.reg.toString(16).padStart(4, '0')} HL=${this.registerHL.reg.toString(16).padStart(4, '0')}`);
    }
    
    this.increaseRReg();
    this.executeOpcode(opcode);
    
    // Handle EI instruction pending
    if (opcode !== 0xFB && this.EIPending) {
      this.EIPending = false;
      this.IFF1 = true;
      this.IFF2 = true;
    }
    
    if (this.opcodeCycle === 0) {
      // Opcode didn't set cycle count, using default
      this.opcodeCycle = 4;
    }
    
    return this.opcodeCycle;
  }
  
  private increaseRReg(): void {
    if ((this.registerR & 127) === 127) {
      this.registerR = this.registerR & 128;
    } else {
      this.registerR++;
    }
  }
  
  // Helper: Test bit in value
  private testBit(value: number, bit: number): boolean {
    return ((value >> bit) & 1) === 1;
  }

  // Helper: Set bit in value
  private bitSet(value: number, bit: number): number {
    return value | (1 << bit);
  }

  // Helper: Reset bit in value
  private bitReset(value: number, bit: number): number {
    return value & ~(1 << bit);
  }

  // Helper: Read 16-bit word from PC
  private readWord(): number {
    const low = this.readMemory(this.programCounter);
    const high = this.readMemory((this.programCounter + 1) & 0xFFFF);
    return ((high << 8) | low) & 0xFFFF;
  }

  // Helper: Calculate parity
  private calculateParity(value: number): boolean {
    let count = 0;
    for (let i = 0; i < 8; i++) {
      if (this.testBit(value, i)) count++;
    }
    return (count % 2) === 0;
  }

  // 8-bit load immediate
  private cpu8BitLoadImmediate(reg: Z80Register, isHigh: boolean): void {
    this.opcodeCycle = 7;
    const n = this.readMemory(this.programCounter);
    this.programCounter = (this.programCounter + 1) & 0xFFFF;
    if (isHigh) reg.hi = n;
    else reg.lo = n;
  }

  // 8-bit register load
  private cpu8BitRegLoad(dest: Z80Register, destHigh: boolean, src: Z80Register, srcHigh: boolean): void {
    this.opcodeCycle = 4;
    const value = srcHigh ? src.hi : src.lo;
    if (destHigh) dest.hi = value;
    else dest.lo = value;
  }

  // 8-bit load from memory
  private cpu8BitLoadFromMemory(reg: Z80Register, isHigh: boolean, address: number): void {
    this.opcodeCycle = 7;
    const value = this.readMemory(address);
    if (isHigh) reg.hi = value;
    else reg.lo = value;
  }

  // 16-bit load
  private cpu16BitLoad(reg: Z80Register): void {
    this.opcodeCycle = 10;
    const value = this.readWord();
    this.programCounter = (this.programCounter + 2) & 0xFFFF;
    reg.reg = value;
  }

  // 8-bit ADD
  private cpu8BitAdd(reg: Z80Register, value: number, cycles: number, useImmediate: boolean, addCarry: boolean): void {
    this.opcodeCycle = cycles;
    const a = reg.hi;
    let toAdd = value;

    if (useImmediate) {
      toAdd = this.readMemory(this.programCounter);
      this.programCounter = (this.programCounter + 1) & 0xFFFF;
    }

    if (addCarry && this.testBit(this.registerAF.lo, FLAG_C)) {
      toAdd++;
    }

    const result = a + toAdd;
    reg.hi = result & 0xFF;

    // Set flags
    this.registerAF.lo = 0;
    if (this.testBit(reg.hi, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
    if (reg.hi === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
    if (((value ^ a ^ 0x80) & (value ^ result) & 0x80)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
    if ((a ^ result ^ value) & 0x10) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_H);
    if (result > 0xFF) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
  }

  // 8-bit SUB
  private cpu8BitSub(reg: Z80Register, value: number, cycles: number, useImmediate: boolean, subCarry: boolean): void {
    this.opcodeCycle = cycles;
    const a = reg.hi;
    let toSub = value;

    if (useImmediate) {
      toSub = this.readMemory(this.programCounter);
      this.programCounter = (this.programCounter + 1) & 0xFFFF;
    }

    if (subCarry && this.testBit(this.registerAF.lo, FLAG_C)) {
      toSub++;
    }

    const result = a - toSub;
    reg.hi = result & 0xFF;

    // Set flags
    this.registerAF.lo = 0;
    if (reg.hi === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
    this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_N);
    if (a < toSub) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
    if ((a ^ result ^ value) & 0x10) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_H);
    if (this.testBit(reg.hi, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
    if (((value ^ a) & (a ^ result) & 0x80)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
  }

  // 8-bit AND
  private cpu8BitAnd(reg: Z80Register, value: number, cycles: number, useImmediate: boolean): void {
    this.opcodeCycle = cycles;
    let toAnd = value;

    if (useImmediate) {
      toAnd = this.readMemory(this.programCounter);
      this.programCounter = (this.programCounter + 1) & 0xFFFF;
    }

    reg.hi &= toAnd;
    this.registerAF.lo = 0;
    if (reg.hi === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
    this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_H);
    if (this.testBit(reg.hi, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
    if (this.calculateParity(reg.hi)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
  }

  // 8-bit OR
  private cpu8BitOr(reg: Z80Register, value: number, cycles: number, useImmediate: boolean): void {
    this.opcodeCycle = cycles;
    let toOr = value;

    if (useImmediate) {
      toOr = this.readMemory(this.programCounter);
      this.programCounter = (this.programCounter + 1) & 0xFFFF;
    }

    reg.hi |= toOr;
    this.registerAF.lo = 0;
    if (reg.hi === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
    if (this.testBit(reg.hi, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
    if (this.calculateParity(reg.hi)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
  }

  // 8-bit XOR
  private cpu8BitXor(reg: Z80Register, value: number, cycles: number, useImmediate: boolean): void {
    this.opcodeCycle = cycles;
    let toXor = value;

    if (useImmediate) {
      toXor = this.readMemory(this.programCounter);
      this.programCounter = (this.programCounter + 1) & 0xFFFF;
    }

    reg.hi ^= toXor;
    this.registerAF.lo = 0;
    if (reg.hi === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
    if (this.testBit(reg.hi, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
    if (this.calculateParity(reg.hi)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
  }

  // 8-bit COMPARE
  private cpu8BitCompare(value: number, cycles: number, useImmediate: boolean): void {
    this.opcodeCycle = cycles;
    const a = this.registerAF.hi;
    let toCompare = value;

    if (useImmediate) {
      toCompare = this.readMemory(this.programCounter);
      this.programCounter = (this.programCounter + 1) & 0xFFFF;
    }

    const result = (a - toCompare) & 0xFF;

    this.registerAF.lo = 0;
    if (result === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
    this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_N);
    if (a < toCompare) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
    if ((a ^ result ^ toCompare) & 0x10) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_H);
    if (this.testBit(result, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
    if (((toCompare ^ a) & (a ^ result) & 0x80)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
  }

  // 8-bit INC
  private cpu8BitInc(reg: Z80Register, isHigh: boolean, cycles: number): void {
    this.opcodeCycle = cycles;
    const before = isHigh ? reg.hi : reg.lo;
    const result = (before + 1) & 0xFF;
    if (isHigh) reg.hi = result;
    else reg.lo = result;

    if (result === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
    if ((before & 0xF) === 0xF) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_H);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
    if (this.testBit(result, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
    if (before === 127) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
  }

  // 8-bit DEC
  private cpu8BitDec(reg: Z80Register, isHigh: boolean, cycles: number): void {
    this.opcodeCycle = cycles;
    const before = isHigh ? reg.hi : reg.lo;
    const result = (before - 1) & 0xFF;
    if (isHigh) reg.hi = result;
    else reg.lo = result;

    if (result === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
    if ((before & 0x0F) === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_H);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
    if ((before as any) === 0x80) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
    this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_N);
    if (this.testBit(result, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
  }

  // 16-bit INC
  private cpu16BitInc(reg: Z80Register, cycles: number): void {
    this.opcodeCycle = cycles;
    reg.reg = (reg.reg + 1) & 0xFFFF;
  }

  // 16-bit DEC
  private cpu16BitDec(reg: Z80Register, cycles: number): void {
    this.opcodeCycle = cycles;
    reg.reg = (reg.reg - 1) & 0xFFFF;
  }

  // 16-bit ADD
  private cpu16BitAdd(destReg: Z80Register, srcReg: Z80Register, cycles: number): void {
    this.opcodeCycle = cycles;
    const before = destReg.reg;
    const result = before + srcReg.reg;

    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
    if (result & 0xFFFF0000) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);
    if (((before & 0x0FFF) + (srcReg.reg & 0x0FFF)) > 0x0FFF) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_H);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);

    destReg.reg = result & 0xFFFF;
  }

  // JUMP
  private cpuJump(useCondition: boolean, flag: number, condition: boolean): void {
    this.opcodeCycle = 10;
    if (!useCondition) {
      const nn = this.readWord();
      this.programCounter = (this.programCounter + 2) & 0xFFFF;
      this.programCounter = nn;
      return;
    }

    if (this.testBit(this.registerAF.lo, flag) === condition) {
      const nn = this.readWord();
      this.programCounter = nn;
    } else {
      this.programCounter = (this.programCounter + 2) & 0xFFFF;
    }
  }

  // JUMP RELATIVE (JR)
  private cpuJumpImmediate(useCondition: boolean, flag: number, condition: boolean): void {
    this.opcodeCycle = 12;
    const offset = this.readMemory(this.programCounter) as number;
    const signedOffset = offset > 127 ? offset - 256 : offset;

    if (!useCondition) {
      this.programCounter = (this.programCounter + signedOffset) & 0xFFFF;
    } else if (this.testBit(this.registerAF.lo, flag) === condition) {
      this.programCounter = (this.programCounter + signedOffset) & 0xFFFF;
    } else {
      this.opcodeCycle = 7;
    }
    this.programCounter = (this.programCounter + 1) & 0xFFFF;
  }

  // CALL
  private cpuCall(useCondition: boolean, flag: number, condition: boolean): void {
    this.opcodeCycle = 17;
    if (!useCondition) {
      const nn = this.readWord();
      this.programCounter = (this.programCounter + 2) & 0xFFFF;
      this.pushWordOntoStack(this.programCounter);
      this.programCounter = nn;
      return;
    }

    if (this.testBit(this.registerAF.lo, flag) === condition) {
      const nn = this.readWord();
      this.programCounter = (this.programCounter + 2) & 0xFFFF;
      this.pushWordOntoStack(this.programCounter);
      this.programCounter = nn;
    } else {
      this.opcodeCycle = 10;
      this.programCounter = (this.programCounter + 2) & 0xFFFF;
    }
  }

  // RETURN
  private cpuReturn(useCondition: boolean, flag: number, condition: boolean): void {
    this.opcodeCycle = 11;
    if (!useCondition) {
      this.programCounter = this.popWordOffStack();
      return;
    }

    if (this.testBit(this.registerAF.lo, flag) === condition) {
      this.programCounter = this.popWordOffStack();
    } else {
      this.opcodeCycle = 5;
    }
  }

  // RST (Restart)
  private cpuRestart(address: number): void {
    this.pushWordOntoStack(this.programCounter);
    this.opcodeCycle = 11;
    this.programCounter = address;
  }

  // RLC - Rotate Left Circular
  private cpuRLC(reg: Z80Register, isHigh: boolean, isAReg: boolean): void {
    this.opcodeCycle = isAReg ? 4 : 8;
    let value = isHigh ? reg.hi : reg.lo;
    const msb = this.testBit(value, 7);

    value = (value << 1) & 0xFF;
    if (msb) {
      this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
      value = this.bitSet(value, 0);
    } else {
      this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);
    }

    if (isHigh) reg.hi = value;
    else reg.lo = value;

    if (!isAReg) {
      if (value === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
      else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
      if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
      else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
      if (this.calculateParity(value)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
      else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
    }

    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
  }

  // RRC - Rotate Right Circular
  private cpuRRC(reg: Z80Register, isHigh: boolean, isAReg: boolean): void {
    this.opcodeCycle = isAReg ? 4 : 8;
    let value = isHigh ? reg.hi : reg.lo;
    const lsb = this.testBit(value, 0);

    value >>= 1;
    if (lsb) {
      this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
      value = this.bitSet(value, 7);
    } else {
      this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);
    }

    if (isHigh) reg.hi = value;
    else reg.lo = value;

    if (!isAReg) {
      if (value === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
      else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
      if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
      else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
      if (this.calculateParity(value)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
      else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
    }

    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
  }

  // RL - Rotate Left through Carry
  private cpuRL(reg: Z80Register, isHigh: boolean, isAReg: boolean): void {
    this.opcodeCycle = isAReg ? 4 : 8;
    let value = isHigh ? reg.hi : reg.lo;
    const carrySet = this.testBit(this.registerAF.lo, FLAG_C);
    const msb = this.testBit(value, 7);

    value = (value << 1) & 0xFF;
    if (carrySet) value = this.bitSet(value, 0);

    if (msb) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);

    if (isHigh) reg.hi = value;
    else reg.lo = value;

    if (!isAReg) {
      if (value === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
      else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
      if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
      else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
      if (this.calculateParity(value)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
      else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
    }

    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
  }

  // RR - Rotate Right through Carry
  private cpuRR(reg: Z80Register, isHigh: boolean, isAReg: boolean): void {
    this.opcodeCycle = isAReg ? 4 : 8;
    let value = isHigh ? reg.hi : reg.lo;
    const carrySet = this.testBit(this.registerAF.lo, FLAG_C);
    const lsb = this.testBit(value, 0);

    value >>= 1;
    if (carrySet) value = this.bitSet(value, 7);

    if (lsb) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);

    if (isHigh) reg.hi = value;
    else reg.lo = value;

    if (!isAReg) {
      if (value === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
      else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
      if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
      else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
      if (this.calculateParity(value)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
      else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
    }

    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
  }

  // SLA - Shift Left Arithmetic
  private cpuSLA(reg: Z80Register, isHigh: boolean): void {
    this.opcodeCycle = 8;
    let value = isHigh ? reg.hi : reg.lo;
    
    if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);
    
    value = (value << 1) & 0xFF;
    
    if (isHigh) reg.hi = value;
    else reg.lo = value;
    
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
    if (value === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
    if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
    if (this.calculateParity(value)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
  }

  // SRA - Shift Right Arithmetic
  private cpuSRA(reg: Z80Register, isHigh: boolean): void {
    this.opcodeCycle = 8;
    let value = isHigh ? reg.hi : reg.lo;
    
    if (this.testBit(value, 0)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);
    
    const bit7 = value & 0x80;
    value = (value >> 1) | bit7;
    
    if (isHigh) reg.hi = value;
    else reg.lo = value;
    
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
    if (value === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
    if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
    if (this.calculateParity(value)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
  }

  // SLL - Shift Left Logical (undocumented)
  private cpuSLL(reg: Z80Register, isHigh: boolean): void {
    this.opcodeCycle = 8;
    let value = isHigh ? reg.hi : reg.lo;
    
    if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);
    
    value = ((value << 1) | 0x01) & 0xFF;
    
    if (isHigh) reg.hi = value;
    else reg.lo = value;
    
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
    if (value === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
    if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
    if (this.calculateParity(value)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
  }

  // SRL - Shift Right Logical
  private cpuSRL(reg: Z80Register, isHigh: boolean): void {
    this.opcodeCycle = 8;
    let value = isHigh ? reg.hi : reg.lo;
    
    if (this.testBit(value, 0)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);
    
    value = value >> 1;
    
    if (isHigh) reg.hi = value;
    else reg.lo = value;
    
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
    if (value === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
    if (this.calculateParity(value)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
  }

  // DDFD helper methods - IX/IY indexed operations with displacement
  private cpuDDFD_RLC(targetReg: Z80Register, targetHigh: boolean, ixiyReg: number, displacement: number): void {
    const address = (ixiyReg + displacement) & 0xFFFF;
    let value = this.readMemory(address);
    
    if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);
    
    value = ((value << 1) & 0xFE) | (this.testBit(this.registerAF.lo, FLAG_C) ? 1 : 0);
    
    if (targetHigh) targetReg.hi = value;
    else targetReg.lo = value;
    
    this.writeMemory(address, value);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
    if (value === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
    if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
    if (this.calculateParity(value)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
    this.opcodeCycle = 23;
  }

  private cpuDDFD_RRC(targetReg: Z80Register, targetHigh: boolean, ixiyReg: number, displacement: number): void {
    const address = (ixiyReg + displacement) & 0xFFFF;
    let value = this.readMemory(address);
    
    if (this.testBit(value, 0)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);
    
    value = (value >> 1) | (this.testBit(this.registerAF.lo, FLAG_C) ? 0x80 : 0);
    
    if (targetHigh) targetReg.hi = value;
    else targetReg.lo = value;
    
    this.writeMemory(address, value);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
    if (value === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
    if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
    if (this.calculateParity(value)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
    this.opcodeCycle = 23;
  }

  private cpuDDFD_RL(targetReg: Z80Register, targetHigh: boolean, ixiyReg: number, displacement: number): void {
    const address = (ixiyReg + displacement) & 0xFFFF;
    let value = this.readMemory(address);
    const oldCarry = this.testBit(this.registerAF.lo, FLAG_C) ? 1 : 0;
    
    if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);
    
    value = ((value << 1) & 0xFE) | oldCarry;
    
    if (targetHigh) targetReg.hi = value;
    else targetReg.lo = value;
    
    this.writeMemory(address, value);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
    if (value === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
    if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
    if (this.calculateParity(value)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
    this.opcodeCycle = 23;
  }

  private cpuDDFD_RR(targetReg: Z80Register, targetHigh: boolean, ixiyReg: number, displacement: number): void {
    const address = (ixiyReg + displacement) & 0xFFFF;
    let value = this.readMemory(address);
    const oldCarry = this.testBit(this.registerAF.lo, FLAG_C) ? 0x80 : 0;
    
    if (this.testBit(value, 0)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);
    
    value = (value >> 1) | oldCarry;
    
    if (targetHigh) targetReg.hi = value;
    else targetReg.lo = value;
    
    this.writeMemory(address, value);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
    if (value === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
    if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
    if (this.calculateParity(value)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
    this.opcodeCycle = 23;
  }

  private cpuDDFD_SLA(targetReg: Z80Register, targetHigh: boolean, ixiyReg: number, displacement: number): void {
    const address = (ixiyReg + displacement) & 0xFFFF;
    let value = this.readMemory(address);
    
    if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);
    
    value = (value << 1) & 0xFE;
    
    if (targetHigh) targetReg.hi = value;
    else targetReg.lo = value;
    
    this.writeMemory(address, value);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
    if (value === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
    if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
    if (this.calculateParity(value)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
    this.opcodeCycle = 23;
  }

  private cpuDDFD_SRA(targetReg: Z80Register, targetHigh: boolean, ixiyReg: number, displacement: number): void {
    const address = (ixiyReg + displacement) & 0xFFFF;
    let value = this.readMemory(address);
    const bit7 = value & 0x80;
    
    if (this.testBit(value, 0)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);
    
    value = (value >> 1) | bit7;
    
    if (targetHigh) targetReg.hi = value;
    else targetReg.lo = value;
    
    this.writeMemory(address, value);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
    if (value === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
    if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
    if (this.calculateParity(value)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
    this.opcodeCycle = 23;
  }

  private cpuDDFD_SLL(targetReg: Z80Register, targetHigh: boolean, ixiyReg: number, displacement: number): void {
    const address = (ixiyReg + displacement) & 0xFFFF;
    let value = this.readMemory(address);
    
    if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);
    
    value = ((value << 1) & 0xFE) | 0x01;
    
    if (targetHigh) targetReg.hi = value;
    else targetReg.lo = value;
    
    this.writeMemory(address, value);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
    if (value === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
    if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
    if (this.calculateParity(value)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
    this.opcodeCycle = 23;
  }

  private cpuDDFD_SRL(targetReg: Z80Register, targetHigh: boolean, ixiyReg: number, displacement: number): void {
    const address = (ixiyReg + displacement) & 0xFFFF;
    let value = this.readMemory(address);
    
    if (this.testBit(value, 0)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);
    
    value = value >> 1;
    
    if (targetHigh) targetReg.hi = value;
    else targetReg.lo = value;
    
    this.writeMemory(address, value);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
    if (value === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
    if (this.calculateParity(value)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
    this.opcodeCycle = 23;
  }

  private cpuDDFD_TestBit(ixiyReg: number, displacement: number, bit: number): void {
    const address = (ixiyReg + displacement) & 0xFFFF;
    const value = this.readMemory(address);
    const result = this.testBit(value, bit);
    
    if (result) this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
    else this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
    
    this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_H);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
    if (result) this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
    else this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
    
    this.opcodeCycle = 20;
  }

  private executeOpcode(opcode: number): void {
    switch (opcode) {
      // NOP
      case 0x00: this.opcodeCycle = 4; break;

      // 8-bit load immediate
      case 0x06: this.cpu8BitLoadImmediate(this.registerBC, true); break;
      case 0x0E: this.cpu8BitLoadImmediate(this.registerBC, false); break;
      case 0x16: this.cpu8BitLoadImmediate(this.registerDE, true); break;
      case 0x1E: this.cpu8BitLoadImmediate(this.registerDE, false); break;
      case 0x26: this.cpu8BitLoadImmediate(this.registerHL, true); break;
      case 0x2E: this.cpu8BitLoadImmediate(this.registerHL, false); break;
      case 0x3E: this.cpu8BitLoadImmediate(this.registerAF, true); break;

      // 16-bit loads
      case 0x01: this.cpu16BitLoad(this.registerBC); break;
      case 0x11: this.cpu16BitLoad(this.registerDE); break;
      case 0x21: this.cpu16BitLoad(this.registerHL); break;
      case 0x31: this.cpu16BitLoad(this.stackPointer); break;

      // LD SP, HL
      case 0xF9: this.stackPointer.reg = this.registerHL.reg; this.opcodeCycle = 2; break;

      // LD (nn), HL - Store HL at address nn
      case 0x22: {
        this.opcodeCycle = 16;
        const nn = this.readWord();
        this.programCounter = (this.programCounter + 2) & 0xFFFF;
        this.writeMemory(nn, this.registerHL.reg & 0xFF);
        this.writeMemory((nn + 1) & 0xFFFF, this.registerHL.reg >> 8);
      } break;

      // LD HL, (nn) - Load HL from address nn
      case 0x2A: {
        this.opcodeCycle = 16;
        const nn = this.readWord();
        this.programCounter = (this.programCounter + 2) & 0xFFFF;
        this.registerHL.reg = (this.readMemory((nn + 1) & 0xFFFF) << 8) | this.readMemory(nn);
      } break;

      // PUSH
      case 0xF5: this.pushWordOntoStack(this.registerAF.reg); this.opcodeCycle = 11; break;
      case 0xC5: this.pushWordOntoStack(this.registerBC.reg); this.opcodeCycle = 11; break;
      case 0xD5: this.pushWordOntoStack(this.registerDE.reg); this.opcodeCycle = 11; break;
      case 0xE5: this.pushWordOntoStack(this.registerHL.reg); this.opcodeCycle = 11; break;

      // POP
      case 0xF1: this.registerAF.reg = this.popWordOffStack(); this.opcodeCycle = 10; break;
      case 0xC1: this.registerBC.reg = this.popWordOffStack(); this.opcodeCycle = 10; break;
      case 0xD1: this.registerDE.reg = this.popWordOffStack(); this.opcodeCycle = 10; break;
      case 0xE1: this.registerHL.reg = this.popWordOffStack(); this.opcodeCycle = 10; break;

      // 8-bit loads from memory (HL)
      case 0x7E: this.cpu8BitLoadFromMemory(this.registerAF, true, this.registerHL.reg); break;
      case 0x46: this.cpu8BitLoadFromMemory(this.registerBC, true, this.registerHL.reg); break;
      case 0x4E: this.cpu8BitLoadFromMemory(this.registerBC, false, this.registerHL.reg); break;
      case 0x56: this.cpu8BitLoadFromMemory(this.registerDE, true, this.registerHL.reg); break;
      case 0x5E: this.cpu8BitLoadFromMemory(this.registerDE, false, this.registerHL.reg); break;
      case 0x66: this.cpu8BitLoadFromMemory(this.registerHL, true, this.registerHL.reg); break;
      case 0x6E: this.cpu8BitLoadFromMemory(this.registerHL, false, this.registerHL.reg); break;

      // 8-bit loads from memory (BC)
      case 0x0A: this.cpu8BitLoadFromMemory(this.registerAF, true, this.registerBC.reg); break;

      // 8-bit loads from memory (DE)
      case 0x1A: this.cpu8BitLoadFromMemory(this.registerAF, true, this.registerDE.reg); break;

      // Write register to memory (HL)
      case 0x70: this.writeMemory(this.registerHL.reg, this.registerBC.hi); this.opcodeCycle = 7; break;
      case 0x71: this.writeMemory(this.registerHL.reg, this.registerBC.lo); this.opcodeCycle = 7; break;
      case 0x72: this.writeMemory(this.registerHL.reg, this.registerDE.hi); this.opcodeCycle = 7; break;
      case 0x73: this.writeMemory(this.registerHL.reg, this.registerDE.lo); this.opcodeCycle = 7; break;
      case 0x74: this.writeMemory(this.registerHL.reg, this.registerHL.hi); this.opcodeCycle = 7; break;
      case 0x75: this.writeMemory(this.registerHL.reg, this.registerHL.lo); this.opcodeCycle = 7; break;
      case 0x77: this.writeMemory(this.registerHL.reg, this.registerAF.hi); this.opcodeCycle = 7; break;

      // Write A to memory (BC/DE)
      case 0x02: this.writeMemory(this.registerBC.reg, this.registerAF.hi); this.opcodeCycle = 7; break;
      case 0x12: this.writeMemory(this.registerDE.reg, this.registerAF.hi); this.opcodeCycle = 7; break;

      // 16-bit INC
      case 0x03: this.cpu16BitInc(this.registerBC, 6); break;
      case 0x13: this.cpu16BitInc(this.registerDE, 6); break;
      case 0x23: this.cpu16BitInc(this.registerHL, 6); break;
      case 0x33: this.cpu16BitInc(this.stackPointer, 6); break;

      // 16-bit DEC
      case 0x0B: this.cpu16BitDec(this.registerBC, 6); break;
      case 0x1B: this.cpu16BitDec(this.registerDE, 6); break;
      case 0x2B: this.cpu16BitDec(this.registerHL, 6); break;
      case 0x3B: this.cpu16BitDec(this.stackPointer, 6); break;

      // 8-bit INC
      case 0x3C: this.cpu8BitInc(this.registerAF, true, 4); break;
      case 0x04: this.cpu8BitInc(this.registerBC, true, 4); break;
      case 0x0C: this.cpu8BitInc(this.registerBC, false, 4); break;
      case 0x14: this.cpu8BitInc(this.registerDE, true, 4); break;
      case 0x1C: this.cpu8BitInc(this.registerDE, false, 4); break;
      case 0x24: this.cpu8BitInc(this.registerHL, true, 4); break;
      case 0x2C: this.cpu8BitInc(this.registerHL, false, 4); break;

      // 8-bit DEC
      case 0x3D: this.cpu8BitDec(this.registerAF, true, 4); break;
      case 0x05: this.cpu8BitDec(this.registerBC, true, 4); break;
      case 0x0D: this.cpu8BitDec(this.registerBC, false, 4); break;
      case 0x15: this.cpu8BitDec(this.registerDE, true, 4); break;
      case 0x1D: this.cpu8BitDec(this.registerDE, false, 4); break;
      case 0x25: this.cpu8BitDec(this.registerHL, true, 4); break;
      case 0x2D: this.cpu8BitDec(this.registerHL, false, 4); break;

      // 16-bit ADD HL
      case 0x09: this.cpu16BitAdd(this.registerHL, this.registerBC, 11); break;
      case 0x19: this.cpu16BitAdd(this.registerHL, this.registerDE, 11); break;
      case 0x29: this.cpu16BitAdd(this.registerHL, this.registerHL, 11); break;
      case 0x39: this.cpu16BitAdd(this.registerHL, this.stackPointer, 11); break;

      // 8-bit register loads (LD r, r')
      // A <- r
      case 0x7F: this.cpu8BitRegLoad(this.registerAF, true, this.registerAF, true); break;
      case 0x78: this.cpu8BitRegLoad(this.registerAF, true, this.registerBC, true); break;
      case 0x79: this.cpu8BitRegLoad(this.registerAF, true, this.registerBC, false); break;
      case 0x7A: this.cpu8BitRegLoad(this.registerAF, true, this.registerDE, true); break;
      case 0x7B: this.cpu8BitRegLoad(this.registerAF, true, this.registerDE, false); break;
      case 0x7C: this.cpu8BitRegLoad(this.registerAF, true, this.registerHL, true); break;
      case 0x7D: this.cpu8BitRegLoad(this.registerAF, true, this.registerHL, false); break;
      // B <- r
      case 0x40: this.cpu8BitRegLoad(this.registerBC, true, this.registerBC, true); break;
      case 0x41: this.cpu8BitRegLoad(this.registerBC, true, this.registerBC, false); break;
      case 0x42: this.cpu8BitRegLoad(this.registerBC, true, this.registerDE, true); break;
      case 0x43: this.cpu8BitRegLoad(this.registerBC, true, this.registerDE, false); break;
      case 0x44: this.cpu8BitRegLoad(this.registerBC, true, this.registerHL, true); break;
      case 0x45: this.cpu8BitRegLoad(this.registerBC, true, this.registerHL, false); break;
      case 0x47: this.cpu8BitRegLoad(this.registerBC, true, this.registerAF, true); break;
      // C <- r
      case 0x48: this.cpu8BitRegLoad(this.registerBC, false, this.registerBC, true); break;
      case 0x49: this.cpu8BitRegLoad(this.registerBC, false, this.registerBC, false); break;
      case 0x4A: this.cpu8BitRegLoad(this.registerBC, false, this.registerDE, true); break;
      case 0x4B: this.cpu8BitRegLoad(this.registerBC, false, this.registerDE, false); break;
      case 0x4C: this.cpu8BitRegLoad(this.registerBC, false, this.registerHL, true); break;
      case 0x4D: this.cpu8BitRegLoad(this.registerBC, false, this.registerHL, false); break;
      case 0x4F: this.cpu8BitRegLoad(this.registerBC, false, this.registerAF, true); break;
      // D <- r
      case 0x50: this.cpu8BitRegLoad(this.registerDE, true, this.registerBC, true); break;
      case 0x51: this.cpu8BitRegLoad(this.registerDE, true, this.registerBC, false); break;
      case 0x52: this.cpu8BitRegLoad(this.registerDE, true, this.registerDE, true); break;
      case 0x53: this.cpu8BitRegLoad(this.registerDE, true, this.registerDE, false); break;
      case 0x54: this.cpu8BitRegLoad(this.registerDE, true, this.registerHL, true); break;
      case 0x55: this.cpu8BitRegLoad(this.registerDE, true, this.registerHL, false); break;
      case 0x57: this.cpu8BitRegLoad(this.registerDE, true, this.registerAF, true); break;
      // E <- r
      case 0x58: this.cpu8BitRegLoad(this.registerDE, false, this.registerBC, true); break;
      case 0x59: this.cpu8BitRegLoad(this.registerDE, false, this.registerBC, false); break;
      case 0x5A: this.cpu8BitRegLoad(this.registerDE, false, this.registerDE, true); break;
      case 0x5B: this.cpu8BitRegLoad(this.registerDE, false, this.registerDE, false); break;
      case 0x5C: this.cpu8BitRegLoad(this.registerDE, false, this.registerHL, true); break;
      case 0x5D: this.cpu8BitRegLoad(this.registerDE, false, this.registerHL, false); break;
      case 0x5F: this.cpu8BitRegLoad(this.registerDE, false, this.registerAF, true); break;
      // H <- r
      case 0x60: this.cpu8BitRegLoad(this.registerHL, true, this.registerBC, true); break;
      case 0x61: this.cpu8BitRegLoad(this.registerHL, true, this.registerBC, false); break;
      case 0x62: this.cpu8BitRegLoad(this.registerHL, true, this.registerDE, true); break;
      case 0x63: this.cpu8BitRegLoad(this.registerHL, true, this.registerDE, false); break;
      case 0x64: this.cpu8BitRegLoad(this.registerHL, true, this.registerHL, true); break;
      case 0x65: this.cpu8BitRegLoad(this.registerHL, true, this.registerHL, false); break;
      case 0x67: this.cpu8BitRegLoad(this.registerHL, true, this.registerAF, true); break;
      // L <- r
      case 0x68: this.cpu8BitRegLoad(this.registerHL, false, this.registerBC, true); break;
      case 0x69: this.cpu8BitRegLoad(this.registerHL, false, this.registerBC, false); break;
      case 0x6A: this.cpu8BitRegLoad(this.registerHL, false, this.registerDE, true); break;
      case 0x6B: this.cpu8BitRegLoad(this.registerHL, false, this.registerDE, false); break;
      case 0x6C: this.cpu8BitRegLoad(this.registerHL, false, this.registerHL, true); break;
      case 0x6D: this.cpu8BitRegLoad(this.registerHL, false, this.registerHL, false); break;
      case 0x6F: this.cpu8BitRegLoad(this.registerHL, false, this.registerAF, true); break;

      // 8-bit ADD A, r
      case 0x87: this.cpu8BitAdd(this.registerAF, this.registerAF.hi, 4, false, false); break;
      case 0x80: this.cpu8BitAdd(this.registerAF, this.registerBC.hi, 4, false, false); break;
      case 0x81: this.cpu8BitAdd(this.registerAF, this.registerBC.lo, 4, false, false); break;
      case 0x82: this.cpu8BitAdd(this.registerAF, this.registerDE.hi, 4, false, false); break;
      case 0x83: this.cpu8BitAdd(this.registerAF, this.registerDE.lo, 4, false, false); break;
      case 0x84: this.cpu8BitAdd(this.registerAF, this.registerHL.hi, 4, false, false); break;
      case 0x85: this.cpu8BitAdd(this.registerAF, this.registerHL.lo, 4, false, false); break;
      case 0x86: this.cpu8BitAdd(this.registerAF, this.readMemory(this.registerHL.reg), 7, false, false); break;
      case 0xC6: this.cpu8BitAdd(this.registerAF, 0, 8, true, false); break;

      // 8-bit ADC A, r
      case 0x8F: this.cpu8BitAdd(this.registerAF, this.registerAF.hi, 4, false, true); break;
      case 0x88: this.cpu8BitAdd(this.registerAF, this.registerBC.hi, 4, false, true); break;
      case 0x89: this.cpu8BitAdd(this.registerAF, this.registerBC.lo, 4, false, true); break;
      case 0x8A: this.cpu8BitAdd(this.registerAF, this.registerDE.hi, 4, false, true); break;
      case 0x8B: this.cpu8BitAdd(this.registerAF, this.registerDE.lo, 4, false, true); break;
      case 0x8C: this.cpu8BitAdd(this.registerAF, this.registerHL.hi, 4, false, true); break;
      case 0x8D: this.cpu8BitAdd(this.registerAF, this.registerHL.lo, 4, false, true); break;
      case 0x8E: this.cpu8BitAdd(this.registerAF, this.readMemory(this.registerHL.reg), 7, false, true); break;
      case 0xCE: this.cpu8BitAdd(this.registerAF, 0, 7, true, true); break;

      // 8-bit SUB A, r
      case 0x97: this.cpu8BitSub(this.registerAF, this.registerAF.hi, 4, false, false); break;
      case 0x90: this.cpu8BitSub(this.registerAF, this.registerBC.hi, 4, false, false); break;
      case 0x91: this.cpu8BitSub(this.registerAF, this.registerBC.lo, 4, false, false); break;
      case 0x92: this.cpu8BitSub(this.registerAF, this.registerDE.hi, 4, false, false); break;
      case 0x93: this.cpu8BitSub(this.registerAF, this.registerDE.lo, 4, false, false); break;
      case 0x94: this.cpu8BitSub(this.registerAF, this.registerHL.hi, 4, false, false); break;
      case 0x95: this.cpu8BitSub(this.registerAF, this.registerHL.lo, 4, false, false); break;
      case 0x96: this.cpu8BitSub(this.registerAF, this.readMemory(this.registerHL.reg), 7, false, false); break;
      case 0xD6: this.cpu8BitSub(this.registerAF, 0, 7, true, false); break;

      // 8-bit SBC A, r
      case 0x9F: this.cpu8BitSub(this.registerAF, this.registerAF.hi, 4, false, true); break;
      case 0x98: this.cpu8BitSub(this.registerAF, this.registerBC.hi, 4, false, true); break;
      case 0x99: this.cpu8BitSub(this.registerAF, this.registerBC.lo, 4, false, true); break;
      case 0x9A: this.cpu8BitSub(this.registerAF, this.registerDE.hi, 4, false, true); break;
      case 0x9B: this.cpu8BitSub(this.registerAF, this.registerDE.lo, 4, false, true); break;
      case 0x9C: this.cpu8BitSub(this.registerAF, this.registerHL.hi, 4, false, true); break;
      case 0x9D: this.cpu8BitSub(this.registerAF, this.registerHL.lo, 4, false, true); break;
      case 0x9E: this.cpu8BitSub(this.registerAF, this.readMemory(this.registerHL.reg), 7, false, true); break;
      case 0xDE: this.cpu8BitSub(this.registerAF, 0, 7, true, true); break;

      // 8-bit AND A, r
      case 0xA7: this.cpu8BitAnd(this.registerAF, this.registerAF.hi, 4, false); break;
      case 0xA0: this.cpu8BitAnd(this.registerAF, this.registerBC.hi, 4, false); break;
      case 0xA1: this.cpu8BitAnd(this.registerAF, this.registerBC.lo, 4, false); break;
      case 0xA2: this.cpu8BitAnd(this.registerAF, this.registerDE.hi, 4, false); break;
      case 0xA3: this.cpu8BitAnd(this.registerAF, this.registerDE.lo, 4, false); break;
      case 0xA4: this.cpu8BitAnd(this.registerAF, this.registerHL.hi, 4, false); break;
      case 0xA5: this.cpu8BitAnd(this.registerAF, this.registerHL.lo, 4, false); break;
      case 0xA6: this.cpu8BitAnd(this.registerAF, this.readMemory(this.registerHL.reg), 7, false); break;
      case 0xE6: this.cpu8BitAnd(this.registerAF, 0, 7, true); break;

      // 8-bit OR A, r
      case 0xB7: this.cpu8BitOr(this.registerAF, this.registerAF.hi, 4, false); break;
      case 0xB0: this.cpu8BitOr(this.registerAF, this.registerBC.hi, 4, false); break;
      case 0xB1: this.cpu8BitOr(this.registerAF, this.registerBC.lo, 4, false); break;
      case 0xB2: this.cpu8BitOr(this.registerAF, this.registerDE.hi, 4, false); break;
      case 0xB3: this.cpu8BitOr(this.registerAF, this.registerDE.lo, 4, false); break;
      case 0xB4: this.cpu8BitOr(this.registerAF, this.registerHL.hi, 4, false); break;
      case 0xB5: this.cpu8BitOr(this.registerAF, this.registerHL.lo, 4, false); break;
      case 0xB6: this.cpu8BitOr(this.registerAF, this.readMemory(this.registerHL.reg), 7, false); break;
      case 0xF6: this.cpu8BitOr(this.registerAF, 0, 7, true); break;

      // 8-bit XOR A, r
      case 0xAF: this.cpu8BitXor(this.registerAF, this.registerAF.hi, 4, false); break;
      case 0xA8: this.cpu8BitXor(this.registerAF, this.registerBC.hi, 4, false); break;
      case 0xA9: this.cpu8BitXor(this.registerAF, this.registerBC.lo, 4, false); break;
      case 0xAA: this.cpu8BitXor(this.registerAF, this.registerDE.hi, 4, false); break;
      case 0xAB: this.cpu8BitXor(this.registerAF, this.registerDE.lo, 4, false); break;
      case 0xAC: this.cpu8BitXor(this.registerAF, this.registerHL.hi, 4, false); break;
      case 0xAD: this.cpu8BitXor(this.registerAF, this.registerHL.lo, 4, false); break;
      case 0xAE: this.cpu8BitXor(this.registerAF, this.readMemory(this.registerHL.reg), 7, false); break;
      case 0xEE: this.cpu8BitXor(this.registerAF, 0, 7, true); break;

      // 8-bit CP A, r
      case 0xBF: this.cpu8BitCompare(this.registerAF.hi, 4, false); break;
      case 0xB8: this.cpu8BitCompare(this.registerBC.hi, 4, false); break;
      case 0xB9: this.cpu8BitCompare(this.registerBC.lo, 4, false); break;
      case 0xBA: this.cpu8BitCompare(this.registerDE.hi, 4, false); break;
      case 0xBB: this.cpu8BitCompare(this.registerDE.lo, 4, false); break;
      case 0xBC: this.cpu8BitCompare(this.registerHL.hi, 4, false); break;
      case 0xBD: this.cpu8BitCompare(this.registerHL.lo, 4, false); break;
      case 0xBE: this.cpu8BitCompare(this.readMemory(this.registerHL.reg), 7, false); break;
      case 0xFE: this.cpu8BitCompare(0, 7, true); break;

      // JUMPs
      case 0xC3: this.cpuJump(false, 0, false); break;
      case 0xC2: this.cpuJump(true, FLAG_Z, false); break;
      case 0xCA: this.cpuJump(true, FLAG_Z, true); break;
      case 0xD2: this.cpuJump(true, FLAG_C, false); break;
      case 0xDA: this.cpuJump(true, FLAG_C, true); break;
      case 0xFA: this.cpuJump(true, FLAG_S, true); break;
      case 0xF2: this.cpuJump(true, FLAG_S, false); break;
      case 0xE2: this.cpuJump(true, FLAG_PV, false); break;
      case 0xEA: this.cpuJump(true, FLAG_PV, true); break;
      case 0xE9: this.opcodeCycle = 4; this.programCounter = this.registerHL.reg; break;

      // JUMP RELATIVE
      case 0x18: this.cpuJumpImmediate(false, 0, false); break;
      case 0x20: this.cpuJumpImmediate(true, FLAG_Z, false); break;
      case 0x28: this.cpuJumpImmediate(true, FLAG_Z, true); break;
      case 0x30: this.cpuJumpImmediate(true, FLAG_C, false); break;
      case 0x38: this.cpuJumpImmediate(true, FLAG_C, true); break;

      // I/O Instructions
      case 0xD3: { // OUT (n), A
        this.opcodeCycle = 11;
        const port = this.readMemory(this.programCounter);
        this.programCounter = (this.programCounter + 1) & 0xFFFF;
        this.writeIOMemory(port, this.registerAF.hi);
        break;
      }
      case 0xDB: { // IN A, (n)
        this.opcodeCycle = 11;
        const port = this.readMemory(this.programCounter);
        this.programCounter = (this.programCounter + 1) & 0xFFFF;
        this.registerAF.hi = this.readIOMemory(port);
        break;
      }

      // CALLs
      case 0xCD: this.cpuCall(false, 0, false); break;
      case 0xC4: this.cpuCall(true, FLAG_Z, false); break;
      case 0xCC: this.cpuCall(true, FLAG_Z, true); break;
      case 0xD4: this.cpuCall(true, FLAG_C, false); break;
      case 0xDC: this.cpuCall(true, FLAG_C, true); break;
      case 0xE4: this.cpuCall(true, FLAG_PV, false); break;
      case 0xEC: this.cpuCall(true, FLAG_PV, true); break;
      case 0xF4: this.cpuCall(true, FLAG_S, false); break;
      case 0xFC: this.cpuCall(true, FLAG_S, true); break;

      // RETURNs
      case 0xC9: this.cpuReturn(false, 0, false); this.opcodeCycle = 10; break;
      case 0xC0: this.cpuReturn(true, FLAG_Z, false); break;
      case 0xC8: this.cpuReturn(true, FLAG_Z, true); break;
      case 0xD0: this.cpuReturn(true, FLAG_C, false); break;
      case 0xD8: this.cpuReturn(true, FLAG_C, true); break;
      case 0xF8: this.cpuReturn(true, FLAG_S, true); break;
      case 0xE8: this.cpuReturn(true, FLAG_PV, true); break;
      case 0xE0: this.cpuReturn(true, FLAG_PV, false); break;
      case 0xF0: this.cpuReturn(true, FLAG_S, false); break;

      // RESTARTs
      case 0xC7: this.cpuRestart(0x00); break;
      case 0xCF: this.cpuRestart(0x08); break;
      case 0xD7: this.cpuRestart(0x10); break;
      case 0xDF: this.cpuRestart(0x18); break;
      case 0xE7: this.cpuRestart(0x20); break;
      case 0xEF: this.cpuRestart(0x28); break;
      case 0xF7: this.cpuRestart(0x30); break;
      case 0xFF: this.cpuRestart(0x38); break;

      // ROTATE A register
      case 0x07: this.cpuRLC(this.registerAF, true, true); break;
      case 0x0F: this.cpuRRC(this.registerAF, true, true); break;
      case 0x17: this.cpuRL(this.registerAF, true, true); break;
      case 0x1F: this.cpuRR(this.registerAF, true, true); break;

      // Memory operations (HL)
      case 0x34: { // INC (HL)
        const addr = this.registerHL.reg;
        const before = this.readMemory(addr);
        const result = (before + 1) & 0xFF;
        this.writeMemory(addr, result);
        this.opcodeCycle = 11;
        if (result === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
        if ((before & 0xF) === 0xF) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_H);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
        if (this.testBit(result, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
        if (before === 127) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
      } break;

      case 0x35: { // DEC (HL)
        const addr = this.registerHL.reg;
        const before = this.readMemory(addr);
        const result = (before - 1) & 0xFF;
        this.writeMemory(addr, result);
        this.opcodeCycle = 11;
        if (result === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
        this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_N);
        if ((before & 0x0F) === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_H);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
        if (this.testBit(result, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
        if (before === 0x80) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
      } break;

      case 0x36: { // LD (HL), n
        this.opcodeCycle = 10;
        const n = this.readMemory(this.programCounter);
        this.programCounter = (this.programCounter + 1) & 0xFFFF;
        this.writeMemory(this.registerHL.reg, n);
      } break;

      // Special operations
      case 0x08: { // EX AF, AF'
        const temp = this.registerAF.reg;
        this.registerAF.reg = this.registerAFPrime.reg;
        this.registerAFPrime.reg = temp;
        this.opcodeCycle = 4;
      } break;
      
      case 0x10: { // DJNZ d
        this.registerBC.hi = (this.registerBC.hi - 1) & 0xFF;
        this.opcodeCycle = 8;
        if (this.registerBC.hi !== 0) {
          const n = this.readMemory(this.programCounter);
          const signedN = n > 127 ? n - 256 : n;
          this.programCounter = (this.programCounter + signedN) & 0xFFFF;
          this.opcodeCycle = 13;
        }
        this.programCounter = (this.programCounter + 1) & 0xFFFF;
      } break;
      
      case 0x27: { // DAA - Decimal Adjust Accumulator
        this.opcodeCycle = 4;
        let i = this.registerAF.hi;
        const cSet = this.testBit(this.registerAF.lo, FLAG_C);
        const hSet = this.testBit(this.registerAF.lo, FLAG_H);
        const nSet = this.testBit(this.registerAF.lo, FLAG_N);
        if (cSet) i |= 0x100;
        if (hSet) i |= 0x200;
        if (nSet) i |= 0x400;
        this.registerAF.reg = this.daaTable[i] || 0;
      } break;
      
      case 0x2F: { // CPL - Complement accumulator
        this.opcodeCycle = 4;
        this.registerAF.hi ^= 0xFF;
        this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_N);
        this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_H);
      } break;
      
      case 0x32: { // LD (nn), A
        const nn = this.readWord();
        this.programCounter = (this.programCounter + 2) & 0xFFFF;
        this.writeMemory(nn, this.registerAF.hi);
        this.opcodeCycle = 13;
      } break;
      
      case 0x37: { // SCF - Set Carry Flag
        this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
        this.opcodeCycle = 4;
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
      } break;
      
      case 0x3A: { // LD A, (nn)
        const nn = this.readWord();
        this.programCounter = (this.programCounter + 2) & 0xFFFF;
        this.opcodeCycle = 13;
        this.registerAF.hi = this.readMemory(nn);
      } break;
      
      case 0x3F: { // CCF - Complement Carry Flag
        this.opcodeCycle = 4;
        if (this.testBit(this.registerAF.lo, FLAG_C)) {
          this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);
          this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_H);
        } else {
          this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
          this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
        }
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
      } break;
      
      case 0xD9: { // EXX - Exchange BC, DE, HL with their shadow registers
        let temp = this.registerBC.reg;
        this.registerBC.reg = this.registerBCPrime.reg;
        this.registerBCPrime.reg = temp;
        temp = this.registerDE.reg;
        this.registerDE.reg = this.registerDEPrime.reg;
        this.registerDEPrime.reg = temp;
        temp = this.registerHL.reg;
        this.registerHL.reg = this.registerHLPrime.reg;
        this.registerHLPrime.reg = temp;
        this.opcodeCycle = 4;
      } break;
      
      case 0xEB: { // EX DE, HL
        const temp = this.registerDE.reg;
        this.registerDE.reg = this.registerHL.reg;
        this.registerHL.reg = temp;
        this.opcodeCycle = 4;
      } break;

      // Extended instructions
      case 0xCB: this.executeCBOpcode(); break;
      case 0xED: this.executeEDOpcode(); break;
      case 0xDD: this.executeDDFDOpcode(true); break;
      case 0xFD: this.executeDDFDOpcode(false); break;

      // HALT
      case 0x76: 
        this.halted = true;
        if ((this as any).debugBootROM) {
          const pc = this._programCounterStart.toString(16).padStart(4, '0').toUpperCase();
          const iff1 = this.IFF1 ? 1 : 0;
          const iff2 = this.IFF2 ? 1 : 0;
          const intMode = this.interruptMode;
          console.log(`[HALT] CPU halted at PC=0x${pc}, IFF1=${iff1}, IFF2=${iff2}, IM=${intMode}`);
        }
        this.opcodeCycle = 4;
        break;

      // DI
      case 0xF3: this.IFF1 = false; this.IFF2 = false; this.opcodeCycle = 4; break;

      // EI
      case 0xFB: this.EIPending = true; this.opcodeCycle = 4; break;

      default:
        // Unimplemented opcode
        this.opcodeCycle = 4;
        break;
    }
  }

  private executeCBOpcode(): void {
    const opcode = this.readMemory(this.programCounter);
    this.programCounter = (this.programCounter + 1) & 0xFFFF;
    this.increaseRReg();
    
    // CB opcodes - bit operations
    switch (opcode) {
      // RLC r
      case 0x00: this.cpuRLC(this.registerBC, true, false); break;
      case 0x01: this.cpuRLC(this.registerBC, false, false); break;
      case 0x02: this.cpuRLC(this.registerDE, true, false); break;
      case 0x03: this.cpuRLC(this.registerDE, false, false); break;
      case 0x04: this.cpuRLC(this.registerHL, true, false); break;
      case 0x05: this.cpuRLC(this.registerHL, false, false); break;
      case 0x07: this.cpuRLC(this.registerAF, true, false); break;
      case 0x06: { // RLC (HL)
        const addr = this.registerHL.reg;
        let value = this.readMemory(addr);
        const msb = this.testBit(value, 7);
        value = (value << 1) & 0xFF;
        if (msb) {
          this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
          value = this.bitSet(value, 0);
        } else {
          this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);
        }
        this.writeMemory(addr, value);
        this.opcodeCycle = 15;
        if (value === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
        if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
        if (this.calculateParity(value)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
      } break;

      // RRC r
      case 0x08: this.cpuRRC(this.registerBC, true, false); break;
      case 0x09: this.cpuRRC(this.registerBC, false, false); break;
      case 0x0A: this.cpuRRC(this.registerDE, true, false); break;
      case 0x0B: this.cpuRRC(this.registerDE, false, false); break;
      case 0x0C: this.cpuRRC(this.registerHL, true, false); break;
      case 0x0D: this.cpuRRC(this.registerHL, false, false); break;
      case 0x0F: this.cpuRRC(this.registerAF, true, false); break;

      // RL r
      case 0x10: this.cpuRL(this.registerBC, true, false); break;
      case 0x11: this.cpuRL(this.registerBC, false, false); break;
      case 0x12: this.cpuRL(this.registerDE, true, false); break;
      case 0x13: this.cpuRL(this.registerDE, false, false); break;
      case 0x14: this.cpuRL(this.registerHL, true, false); break;
      case 0x15: this.cpuRL(this.registerHL, false, false); break;
      case 0x17: this.cpuRL(this.registerAF, true, false); break;

      // RR r
      case 0x18: this.cpuRR(this.registerBC, true, false); break;
      case 0x19: this.cpuRR(this.registerBC, false, false); break;
      case 0x1A: this.cpuRR(this.registerDE, true, false); break;
      case 0x1B: this.cpuRR(this.registerDE, false, false); break;
      case 0x1C: this.cpuRR(this.registerHL, true, false); break;
      case 0x1D: this.cpuRR(this.registerHL, false, false); break;
      case 0x1F: this.cpuRR(this.registerAF, true, false); break;

      // SLA r - Shift Left Arithmetic
      case 0x20: this.cpuSLA(this.registerBC, true); break;
      case 0x21: this.cpuSLA(this.registerBC, false); break;
      case 0x22: this.cpuSLA(this.registerDE, true); break;
      case 0x23: this.cpuSLA(this.registerDE, false); break;
      case 0x24: this.cpuSLA(this.registerHL, true); break;
      case 0x25: this.cpuSLA(this.registerHL, false); break;
      case 0x27: this.cpuSLA(this.registerAF, true); break;
      case 0x26: { // SLA (HL)
        const addr = this.registerHL.reg;
        let value = this.readMemory(addr);
        if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);
        value = (value << 1) & 0xFF;
        this.writeMemory(addr, value);
        this.opcodeCycle = 15;
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
        if (value === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
        if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
        if (this.calculateParity(value)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
      } break;

      // SRA r - Shift Right Arithmetic
      case 0x28: this.cpuSRA(this.registerBC, true); break;
      case 0x29: this.cpuSRA(this.registerBC, false); break;
      case 0x2A: this.cpuSRA(this.registerDE, true); break;
      case 0x2B: this.cpuSRA(this.registerDE, false); break;
      case 0x2C: this.cpuSRA(this.registerHL, true); break;
      case 0x2D: this.cpuSRA(this.registerHL, false); break;
      case 0x2F: this.cpuSRA(this.registerAF, true); break;
      case 0x2E: { // SRA (HL)
        const addr = this.registerHL.reg;
        let value = this.readMemory(addr);
        if (this.testBit(value, 0)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);
        const bit7 = value & 0x80;
        value = (value >> 1) | bit7;
        this.writeMemory(addr, value);
        this.opcodeCycle = 15;
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
        if (value === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
        if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
        if (this.calculateParity(value)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
      } break;

      // SLL r - Shift Left Logical (undocumented)
      case 0x30: this.cpuSLL(this.registerBC, true); break;
      case 0x31: this.cpuSLL(this.registerBC, false); break;
      case 0x32: this.cpuSLL(this.registerDE, true); break;
      case 0x33: this.cpuSLL(this.registerDE, false); break;
      case 0x34: this.cpuSLL(this.registerHL, true); break;
      case 0x35: this.cpuSLL(this.registerHL, false); break;
      case 0x37: this.cpuSLL(this.registerAF, true); break;
      case 0x36: { // SLL (HL)
        const addr = this.registerHL.reg;
        let value = this.readMemory(addr);
        if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);
        value = ((value << 1) | 0x01) & 0xFF;
        this.writeMemory(addr, value);
        this.opcodeCycle = 15;
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
        if (value === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
        if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
        if (this.calculateParity(value)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
      } break;

      // SRL r - Shift Right Logical
      case 0x38: this.cpuSRL(this.registerBC, true); break;
      case 0x39: this.cpuSRL(this.registerBC, false); break;
      case 0x3A: this.cpuSRL(this.registerDE, true); break;
      case 0x3B: this.cpuSRL(this.registerDE, false); break;
      case 0x3C: this.cpuSRL(this.registerHL, true); break;
      case 0x3D: this.cpuSRL(this.registerHL, false); break;
      case 0x3F: this.cpuSRL(this.registerAF, true); break;
      case 0x3E: { // SRL (HL)
        const addr = this.registerHL.reg;
        let value = this.readMemory(addr);
        if (this.testBit(value, 0)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);
        value = value >> 1;
        this.writeMemory(addr, value);
        this.opcodeCycle = 15;
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
        if (value === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
        if (this.calculateParity(value)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
      } break;

      // BIT b, r - Test bit
      case 0x40: case 0x41: case 0x42: case 0x43: case 0x44: case 0x45: case 0x47: // BIT 0
      case 0x48: case 0x49: case 0x4A: case 0x4B: case 0x4C: case 0x4D: case 0x4F: // BIT 1
      case 0x50: case 0x51: case 0x52: case 0x53: case 0x54: case 0x55: case 0x57: // BIT 2
      case 0x58: case 0x59: case 0x5A: case 0x5B: case 0x5C: case 0x5D: case 0x5F: // BIT 3
      case 0x60: case 0x61: case 0x62: case 0x63: case 0x64: case 0x65: case 0x67: // BIT 4
      case 0x68: case 0x69: case 0x6A: case 0x6B: case 0x6C: case 0x6D: case 0x6F: // BIT 5
      case 0x70: case 0x71: case 0x72: case 0x73: case 0x74: case 0x75: case 0x77: // BIT 6
      case 0x78: case 0x79: case 0x7A: case 0x7B: case 0x7C: case 0x7D: case 0x7F: { // BIT 7
        const bit = (opcode >> 3) & 7;
        const reg = opcode & 7;
        let value = 0;
        if (reg === 0) value = this.registerBC.hi;
        else if (reg === 1) value = this.registerBC.lo;
        else if (reg === 2) value = this.registerDE.hi;
        else if (reg === 3) value = this.registerDE.lo;
        else if (reg === 4) value = this.registerHL.hi;
        else if (reg === 5) value = this.registerHL.lo;
        else if (reg === 7) value = this.registerAF.hi;
        this.opcodeCycle = 8;
        if (this.testBit(value, bit)) this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
        else this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
        this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_H);
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
        if (bit === 7 && this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
        else if (bit === 7) this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
        if (!this.testBit(value, bit)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
      } break;

      // BIT b, (HL)
      case 0x46: case 0x4E: case 0x56: case 0x5E: case 0x66: case 0x6E: case 0x76: case 0x7E: {
        const bit = (opcode >> 3) & 7;
        const value = this.readMemory(this.registerHL.reg);
        this.opcodeCycle = 12;
        if (this.testBit(value, bit)) this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
        else this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
        this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_H);
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
        if (bit === 7 && this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
        else if (bit === 7) this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
        if (!this.testBit(value, bit)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
      } break;

      // RES b, r - Reset bit
      case 0x80: case 0x81: case 0x82: case 0x83: case 0x84: case 0x85: case 0x87: // RES 0
      case 0x88: case 0x89: case 0x8A: case 0x8B: case 0x8C: case 0x8D: case 0x8F: // RES 1
      case 0x90: case 0x91: case 0x92: case 0x93: case 0x94: case 0x95: case 0x97: // RES 2
      case 0x98: case 0x99: case 0x9A: case 0x9B: case 0x9C: case 0x9D: case 0x9F: // RES 3
      case 0xA0: case 0xA1: case 0xA2: case 0xA3: case 0xA4: case 0xA5: case 0xA7: // RES 4
      case 0xA8: case 0xA9: case 0xAA: case 0xAB: case 0xAC: case 0xAD: case 0xAF: // RES 5
      case 0xB0: case 0xB1: case 0xB2: case 0xB3: case 0xB4: case 0xB5: case 0xB7: // RES 6
      case 0xB8: case 0xB9: case 0xBA: case 0xBB: case 0xBC: case 0xBD: case 0xBF: { // RES 7
        const bit = (opcode >> 3) & 7;
        const reg = opcode & 7;
        this.opcodeCycle = 8;
        if (reg === 0) this.registerBC.hi = this.bitReset(this.registerBC.hi, bit);
        else if (reg === 1) this.registerBC.lo = this.bitReset(this.registerBC.lo, bit);
        else if (reg === 2) this.registerDE.hi = this.bitReset(this.registerDE.hi, bit);
        else if (reg === 3) this.registerDE.lo = this.bitReset(this.registerDE.lo, bit);
        else if (reg === 4) this.registerHL.hi = this.bitReset(this.registerHL.hi, bit);
        else if (reg === 5) this.registerHL.lo = this.bitReset(this.registerHL.lo, bit);
        else if (reg === 7) this.registerAF.hi = this.bitReset(this.registerAF.hi, bit);
      } break;

      // RES b, (HL)
      case 0x86: case 0x8E: case 0x96: case 0x9E: case 0xA6: case 0xAE: case 0xB6: case 0xBE: {
        const bit = (opcode >> 3) & 7;
        const addr = this.registerHL.reg;
        const value = this.readMemory(addr);
        this.writeMemory(addr, this.bitReset(value, bit));
        this.opcodeCycle = 15;
      } break;

      // SET b, r - Set bit
      case 0xC0: case 0xC1: case 0xC2: case 0xC3: case 0xC4: case 0xC5: case 0xC7: // SET 0
      case 0xC8: case 0xC9: case 0xCA: case 0xCB: case 0xCC: case 0xCD: case 0xCF: // SET 1
      case 0xD0: case 0xD1: case 0xD2: case 0xD3: case 0xD4: case 0xD5: case 0xD7: // SET 2
      case 0xD8: case 0xD9: case 0xDA: case 0xDB: case 0xDC: case 0xDD: case 0xDF: // SET 3
      case 0xE0: case 0xE1: case 0xE2: case 0xE3: case 0xE4: case 0xE5: case 0xE7: // SET 4
      case 0xE8: case 0xE9: case 0xEA: case 0xEB: case 0xEC: case 0xED: case 0xEF: // SET 5
      case 0xF0: case 0xF1: case 0xF2: case 0xF3: case 0xF4: case 0xF5: case 0xF7: // SET 6
      case 0xF8: case 0xF9: case 0xFA: case 0xFB: case 0xFC: case 0xFD: case 0xFF: { // SET 7
        const bit = (opcode >> 3) & 7;
        const reg = opcode & 7;
        this.opcodeCycle = 8;
        if (reg === 0) this.registerBC.hi = this.bitSet(this.registerBC.hi, bit);
        else if (reg === 1) this.registerBC.lo = this.bitSet(this.registerBC.lo, bit);
        else if (reg === 2) this.registerDE.hi = this.bitSet(this.registerDE.hi, bit);
        else if (reg === 3) this.registerDE.lo = this.bitSet(this.registerDE.lo, bit);
        else if (reg === 4) this.registerHL.hi = this.bitSet(this.registerHL.hi, bit);
        else if (reg === 5) this.registerHL.lo = this.bitSet(this.registerHL.lo, bit);
        else if (reg === 7) this.registerAF.hi = this.bitSet(this.registerAF.hi, bit);
      } break;

      // SET b, (HL)
      case 0xC6: case 0xCE: case 0xD6: case 0xDE: case 0xE6: case 0xEE: case 0xF6: case 0xFE: {
        const bit = (opcode >> 3) & 7;
        const addr = this.registerHL.reg;
        const value = this.readMemory(addr);
        this.writeMemory(addr, this.bitSet(value, bit));
        this.opcodeCycle = 15;
      } break;

      default:
        // Unimplemented CB opcode
        this.opcodeCycle = 8;
        break;
    }
  }

  // ED Opcode Helper Functions

  private cpuOut(address: number, data: number): void {
    this.opcodeCycle = 12;
    this.writeIOMemory(address, data);
  }

  private cpuIn(reg: Z80Register, isHigh: boolean): void {
    this.opcodeCycle = 12;
    const data = this.readIOMemory(this.registerBC.lo);
    
    // Store in register
    if (isHigh) reg.hi = data;
    else reg.lo = data;
    
    // Update flags based on the data read
    if (this.testBit(data, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
    
    if (data === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
    
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
    
    // Parity flag
    let pcount = 0;
    for (let i = 0; i < 8; i++) {
      if (this.testBit(data, i)) pcount++;
    }
    if ((pcount === 0) || ((pcount % 2) === 0)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
  }

  private cpuOUTI(): void {
    const hldata = this.readMemory(this.registerHL.reg);
    this.writeIOMemory(this.registerBC.lo, hldata);
    
    this.cpu16BitInc(this.registerHL, 0);
    this.cpu8BitDec(this.registerBC, true, 0);
    
    this.opcodeCycle = 16;
  }

  private cpuOTIR(): void {
    this.cpuOUTI();
    if (this.registerBC.hi !== 0) {
      this.programCounter = (this.programCounter - 2) & 0xFFFF;
      this.opcodeCycle = 21;
    } else {
      this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
      this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
      this.opcodeCycle = 16;
    }
  }

  private cpuOUTD(): void {
    const hldata = this.readMemory(this.registerHL.reg);
    this.writeIOMemory(this.registerBC.lo, hldata);
    
    this.cpu16BitDec(this.registerHL, 0);
    this.cpu8BitDec(this.registerBC, true, 0);
    
    this.opcodeCycle = 16;
  }

  private cpuOTDR(): void {
    this.cpuOUTD();
    if (this.registerBC.hi !== 0) {
      this.programCounter = (this.programCounter - 2) & 0xFFFF;
      this.opcodeCycle = 21;
    } else {
      this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
      this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
      this.opcodeCycle = 16;
    }
  }

  private cpuINI(): void {
    this.writeMemory(this.registerHL.reg, this.readIOMemory(this.registerBC.lo));
    
    this.cpu16BitInc(this.registerHL, 0);
    this.cpu8BitDec(this.registerBC, true, 0);
    
    this.opcodeCycle = 16;
  }

  private cpuINIR(): void {
    this.cpuINI();
    if (this.registerBC.hi !== 0) {
      this.opcodeCycle = 21;
      this.programCounter = (this.programCounter - 2) & 0xFFFF;
    } else {
      this.opcodeCycle = 16;
    }
  }

  private cpuIND(): void {
    this.writeMemory(this.registerHL.reg, this.readIOMemory(this.registerBC.lo));
    
    this.cpu16BitDec(this.registerHL, 0);
    this.cpu8BitDec(this.registerBC, true, 0);
    
    this.opcodeCycle = 16;
  }

  private cpuINDR(): void {
    this.cpuIND();
    if (this.registerBC.hi !== 0) {
      this.opcodeCycle = 21;
      this.programCounter = (this.programCounter - 2) & 0xFFFF;
    } else {
      this.opcodeCycle = 16;
    }
  }

  private cpuLDI(): void {
    const hldata = this.readMemory(this.registerHL.reg);
    this.writeMemory(this.registerDE.reg, hldata);
    this.cpu16BitInc(this.registerDE, 0);
    this.cpu16BitInc(this.registerHL, 0);
    this.cpu16BitDec(this.registerBC, 0);
    
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
    
    if (this.registerBC.reg === 0) this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
    else this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
    
    this.opcodeCycle = 16;
  }

  private cpuLDIR(): void {
    const bcBefore = this.registerBC.reg;
    const hlBefore = this.registerHL.reg;
    const deBefore = this.registerDE.reg;
    
    this.cpuLDI();
    
    if ((this as any).debugBootROM && (this as any).instructionCount < 10) {
      console.log(`[LDIR] Before: BC=0x${bcBefore.toString(16).padStart(4, '0')}, HL=0x${hlBefore.toString(16).padStart(4, '0')}, DE=0x${deBefore.toString(16).padStart(4, '0')}`);
      console.log(`[LDIR] After:  BC=0x${this.registerBC.reg.toString(16).padStart(4, '0')}, HL=0x${this.registerHL.reg.toString(16).padStart(4, '0')}, DE=0x${this.registerDE.reg.toString(16).padStart(4, '0')}`);
      console.log(`[LDIR] P_FLAG=${this.testBit(this.registerAF.lo, FLAG_PV) ? 1 : 0}, Will repeat: ${this.registerBC.reg !== 0}`);
    }
    
    if (this.registerBC.reg !== 0) {
      this.programCounter = (this.programCounter - 2) & 0xFFFF;
      this.opcodeCycle = 21;
    } else {
      this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
      this.opcodeCycle = 16;
    }
  }

  private cpuLDD(): void {
    const hldata = this.readMemory(this.registerHL.reg);
    this.writeMemory(this.registerDE.reg, hldata);
    
    this.registerDE.reg = (this.registerDE.reg - 1) & 0xFFFF;
    this.registerHL.reg = (this.registerHL.reg - 1) & 0xFFFF;
    this.registerBC.reg = (this.registerBC.reg - 1) & 0xFFFF;
    
    if (this.registerBC.reg === 0) this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
    else this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
    
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
    
    this.opcodeCycle = 16;
  }

  private cpuLDDR(): void {
    this.cpuLDD();
    if (this.registerBC.reg !== 0) {
      this.opcodeCycle = 21;
      this.programCounter = (this.programCounter - 2) & 0xFFFF;
    } else {
      this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
      this.opcodeCycle = 16;
    }
  }

  private cpuCPI(): number {
    const carry = this.testBit(this.registerAF.lo, FLAG_C);
    const res = this.readMemory(this.registerHL.reg);
    
    this.cpu8BitCompare(res, 0, false);
    this.cpu16BitInc(this.registerHL, 0);
    this.cpu16BitDec(this.registerBC, 0);
    
    if (this.registerBC.reg === 0) this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
    else this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
    
    if (!carry) this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);
    else this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
    
    this.opcodeCycle = 16;
    return res;
  }

  private cpuCPIR(): void {
    const hladdress = this.cpuCPI();
    if ((this.registerBC.reg !== 0) && (hladdress !== this.registerAF.hi)) {
      this.opcodeCycle = 21;
      this.programCounter = (this.programCounter - 2) & 0xFFFF;
    } else {
      this.opcodeCycle = 16;
    }
  }

  private cpuCPD(): number {
    const carry = this.testBit(this.registerAF.lo, FLAG_C);
    const res = this.readMemory(this.registerHL.reg);
    
    this.cpu8BitCompare(res, 0, false);
    this.cpu16BitDec(this.registerHL, 0);
    this.cpu16BitDec(this.registerBC, 0);
    
    if (this.registerBC.reg === 0) this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
    else this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
    
    if (!carry) this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);
    else this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
    
    this.opcodeCycle = 16;
    return res;
  }

  private cpuCPDR(): void {
    const hladdress = this.cpuCPD();
    if ((this.registerBC.reg !== 0) && (hladdress !== this.registerAF.hi)) {
      this.opcodeCycle = 21;
      this.programCounter = (this.programCounter - 2) & 0xFFFF;
    } else {
      this.opcodeCycle = 16;
    }
  }

  private cpuLoadNNN(reg: number): void {
    const nn = this.readWord();
    this.programCounter = (this.programCounter + 2) & 0xFFFF;
    this.opcodeCycle = 16;
    this.writeMemory(nn, reg & 0xFF);
    this.writeMemory((nn + 1) & 0xFFFF, reg >> 8);
  }

  private cpuRegLoadNNN(reg: Z80Register): void {
    const nn = this.readWord();
    this.programCounter = (this.programCounter + 2) & 0xFFFF;
    this.opcodeCycle = 16;
    reg.reg = (this.readMemory((nn + 1) & 0xFFFF) << 8) | this.readMemory(nn);
  }

  private cpuNEG(): void {
    const before = this.registerAF.hi;
    
    this.registerAF.lo = 0;
    this.registerAF.hi = (0 - this.registerAF.hi) & 0xFF;
    
    this.opcodeCycle = 8;
    
    const a = this.registerAF.hi;
    
    this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_N);
    
    if (a === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
    
    if (a > 127) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
    
    let htest = 0;
    htest -= (before & 0xF);
    
    if (htest < 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_H);
    
    if (before === 128) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
    
    if (before !== 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
  }

  private cpuRLD(): void {
    this.opcodeCycle = 18;  // Fixed: was 2, should be 18 like Meka
    let hldata = this.readMemory(this.registerHL.reg);
    const nibbleloA = this.registerAF.hi & 0xF;
    const nibbleloHL = hldata & 0xF;
    const nibblehiHL = hldata >> 4;
    
    this.registerAF.hi &= 0xF0;
    this.registerAF.hi |= nibblehiHL;
    hldata = nibbleloHL << 4;
    hldata |= nibbleloA;
    
    this.writeMemory(this.registerHL.reg, hldata);
    
    const a = this.registerAF.hi;
    
    if (this.testBit(a, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
    
    if (a === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
    
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
    
    let pcount = 0;
    for (let i = 0; i < 8; i++) {
      if (this.testBit(a, i)) pcount++;
    }
    
    if ((pcount === 0) || ((pcount % 2) === 0)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
    // CRITICAL FIX: Preserve carry flag (was missing before)
  }

  private cpuRRD(): void {
    this.opcodeCycle = 18;  // Fixed: was 2, should be 18 like Meka
    let hldata = this.readMemory(this.registerHL.reg);
    const nibbleloA = this.registerAF.hi & 0xF;
    const nibbleloHL = hldata & 0xF;
    const nibblehiHL = hldata >> 4;
    
    this.registerAF.hi &= 0xF0;
    this.registerAF.hi |= nibbleloHL;
    hldata = nibbleloA << 4;
    hldata |= nibblehiHL;
    
    this.writeMemory(this.registerHL.reg, hldata);
    
    const a = this.registerAF.hi;
    
    if (this.testBit(a, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
    
    if (a === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
    
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
    
    let pcount = 0;
    for (let i = 0; i < 8; i++) {
      if (this.testBit(a, i)) pcount++;
    }
    
    if ((pcount === 0) || ((pcount % 2) === 0)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
    // CRITICAL FIX: Preserve carry flag (was missing before)
  }

  private cpuLDA_I(): void {
    this.opcodeCycle = 9;
    this.registerAF.hi = this.registerI;
    
    if (this.registerAF.hi === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
    
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
    
    if (this.IFF2) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
    
    if (this.testBit(this.registerAF.hi, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
  }

  private cpuLDA_R(): void {
    this.opcodeCycle = 9;
    this.registerAF.hi = this.registerR;
    
    if (this.registerAF.hi === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
    
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
    
    if (this.IFF2) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
    
    if (this.testBit(this.registerAF.hi, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
  }

  private cpu16BitAddWithCarry(destReg: Z80Register, value: number, cycles: number, useCarry: boolean): void {
    this.opcodeCycle = cycles;
    const before = destReg.reg;
    const carry = useCarry && this.testBit(this.registerAF.lo, FLAG_C) ? 1 : 0;
    const result = before + value + carry;
    
    if (result > 0xFFFF) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);
    
    if ((result & 0xFFFF) === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
    
    if (result & 0x8000) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
    
    if (((before & 0x0FFF) + (value & 0x0FFF) + carry) > 0x0FFF) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_H);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
    
    // Overflow flag
    const signedBefore = (before & 0x8000) ? (before | 0xFFFF0000) : before;
    const signedValue = (value & 0x8000) ? (value | 0xFFFF0000) : value;
    const signedResult = signedBefore + signedValue + carry;
    if (signedResult < -32768 || signedResult > 32767) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
    
    this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
    
    destReg.reg = result & 0xFFFF;
  }

  private cpu16BitSubWithCarry(destReg: Z80Register, value: number, cycles: number, useCarry: boolean): void {
    this.opcodeCycle = cycles;
    const before = destReg.reg;
    const carry = useCarry && this.testBit(this.registerAF.lo, FLAG_C) ? 1 : 0;
    const result = before - value - carry;
    
    if (result < 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);
    
    if ((result & 0xFFFF) === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
    
    if (result & 0x8000) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
    
    if (((before & 0x0FFF) - (value & 0x0FFF) - carry) < 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_H);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
    
    // Overflow flag
    const signedBefore = (before & 0x8000) ? (before | 0xFFFF0000) : before;
    const signedValue = (value & 0x8000) ? (value | 0xFFFF0000) : value;
    const signedResult = signedBefore - signedValue - carry;
    if (signedResult < -32768 || signedResult > 32767) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
    else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
    
    this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_N);
    
    destReg.reg = result & 0xFFFF;
  }

  private executeEDOpcode(): void {
    const opcode = this.readMemory(this.programCounter);
    this.programCounter = (this.programCounter + 1) & 0xFFFF;
    this.increaseRReg();
    
    // ED opcodes - extended operations
    switch (opcode) {
      // OUT (C), r
      case 0x49: this.cpuOut(this.registerBC.lo, this.registerBC.lo); break;
      case 0x41: this.cpuOut(this.registerBC.lo, this.registerBC.hi); break;
      case 0x51: this.cpuOut(this.registerBC.lo, this.registerDE.hi); break;
      case 0x59: this.cpuOut(this.registerBC.lo, this.registerDE.lo); break;
      case 0x61: this.cpuOut(this.registerBC.lo, this.registerHL.hi); break;
      case 0x71: this.cpuOut(this.registerBC.lo, 0); break; // UNOFFICIAL
      case 0x69: this.cpuOut(this.registerBC.lo, this.registerHL.lo); break;
      case 0x79: this.cpuOut(this.registerBC.lo, this.registerAF.hi); break;
      
      // Block I/O operations
      case 0xA3: this.cpuOUTI(); break;
      case 0xB3: this.cpuOTIR(); break;
      case 0xAB: this.cpuOUTD(); break;
      case 0xBB: this.cpuOTDR(); break;
      case 0xA2: this.cpuINI(); break;
      case 0xB2: this.cpuINIR(); break;
      case 0xAA: this.cpuIND(); break;
      case 0xBA: this.cpuINDR(); break;
      
      // ADC HL, rr (16-bit add with carry)
      case 0x4A: this.cpu16BitAddWithCarry(this.registerHL, this.registerBC.reg, 15, true); break;
      case 0x5A: this.cpu16BitAddWithCarry(this.registerHL, this.registerDE.reg, 15, true); break;
      case 0x6A: this.cpu16BitAddWithCarry(this.registerHL, this.registerHL.reg, 15, true); break;
      case 0x7A: this.cpu16BitAddWithCarry(this.registerHL, this.stackPointer.reg, 15, true); break;
      
      // SBC HL, rr (16-bit subtract with carry)
      case 0x42: this.cpu16BitSubWithCarry(this.registerHL, this.registerBC.reg, 15, true); break;
      case 0x52: this.cpu16BitSubWithCarry(this.registerHL, this.registerDE.reg, 15, true); break;
      case 0x62: this.cpu16BitSubWithCarry(this.registerHL, this.registerHL.reg, 15, true); break;
      case 0x72: this.cpu16BitSubWithCarry(this.registerHL, this.stackPointer.reg, 15, true); break;
      
      // Block load operations
      case 0xA0: this.cpuLDI(); break;
      case 0xB0: this.cpuLDIR(); break;
      case 0xA8: this.cpuLDD(); break;
      case 0xB8: this.cpuLDDR(); break;
      
      // Block compare operations
      case 0xA1: this.cpuCPI(); break;
      case 0xB1: this.cpuCPIR(); break;
      case 0xA9: this.cpuCPD(); break;
      case 0xB9: this.cpuCPDR(); break;
      
      // LD (nn), rr (store 16-bit register to memory)
      case 0x43: this.cpuLoadNNN(this.registerBC.reg); break;
      case 0x53: this.cpuLoadNNN(this.registerDE.reg); break;
      case 0x63: this.cpuLoadNNN(this.registerHL.reg); break;
      case 0x73: this.cpuLoadNNN(this.stackPointer.reg); break;
      
      // LD rr, (nn) (load 16-bit register from memory)
      case 0x4B: this.cpuRegLoadNNN(this.registerBC); this.opcodeCycle = 20; break;
      case 0x5B: this.cpuRegLoadNNN(this.registerDE); this.opcodeCycle = 20; break;
      case 0x6B: this.cpuRegLoadNNN(this.registerHL); this.opcodeCycle = 20; break;
      case 0x7B: this.cpuRegLoadNNN(this.stackPointer); this.opcodeCycle = 20; break;
      
      // IN r, (C)
      case 0x40: this.cpuIn(this.registerBC, true); break;
      case 0x48: this.cpuIn(this.registerBC, false); break;
      case 0x50: this.cpuIn(this.registerDE, true); break;
      case 0x58: this.cpuIn(this.registerDE, false); break;
      case 0x60: this.cpuIn(this.registerHL, true); break;
      case 0x68: this.cpuIn(this.registerHL, false); break;
      case 0x78: this.cpuIn(this.registerAF, true); break;
      case 0x70: { // IN (F), (C) - Read to dummy location, sets flags only
        const dummy = this.readIOMemory(this.registerBC.lo);
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
        if (dummy === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
        if ((dummy & 0x80) !== 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
        let pcount = 0;
        for (let i = 0; i < 8; i++) if ((dummy & (1 << i)) !== 0) pcount++;
        if ((pcount === 0) || ((pcount % 2) === 0)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
        this.opcodeCycle = 12;
      } break;
      
      // NEG - Negate accumulator
      case 0x44: this.cpuNEG(); break;
      
      // RRD, RLD - Rotate digit operations
      case 0x67: this.cpuRRD(); this.opcodeCycle = 18; break;
      case 0x6F: this.cpuRLD(); this.opcodeCycle = 18; break;
      
      // RETI - Return from interrupt
      case 0x4D: {
        this.programCounter = this.popWordOffStack();
        this.IFF1 = this.IFF2;
        this.NMIServicing = false;
        this.opcodeCycle = 14;
      } break;
      
      // RETN - Return from non-maskable interrupt
      case 0x45: {
        this.programCounter = this.popWordOffStack();
        this.IFF1 = this.IFF2;
        this.NMIServicing = false;
        this.opcodeCycle = 14;
      } break;
      
      // LD I, A / LD R, A
      case 0x47: this.registerI = this.registerAF.hi; this.opcodeCycle = 9; break;
      case 0x4F: this.registerR = this.registerAF.hi; this.opcodeCycle = 9; break;
      
      // LD A, I / LD A, R
      case 0x57: this.cpuLDA_I(); break;
      case 0x5F: this.cpuLDA_R(); break;
      
      // Interrupt mode changes
      case 0x46: this.interruptMode = 0; this.opcodeCycle = 8; break;
      case 0x56: this.interruptMode = 1; this.opcodeCycle = 8; break;
      case 0x5E: this.interruptMode = 2; this.opcodeCycle = 8; break;
      
      default:
        // Unimplemented ED opcode
        this.opcodeCycle = 8;
        break;
    }
  }

  // DD/FD Opcode Helper Functions

  private getIXIYAddress(ixiy: number): number {
    const offset = this.readMemory(this.programCounter);
    this.programCounter = (this.programCounter + 1) & 0xFFFF;
    // Treat offset as signed byte
    const signedOffset = offset > 127 ? offset - 256 : offset;
    return (ixiy + signedOffset) & 0xFFFF;
  }

  private cpu8BitIXIYLoad(reg: Z80Register, isHigh: boolean, ixiyReg: Z80Register): void {
    const address = this.getIXIYAddress(ixiyReg.reg);
    const value = this.readMemory(address);
    if (isHigh) reg.hi = value;
    else reg.lo = value;
    this.opcodeCycle = 19;
  }

  private cpu8BitMemIXIYLoad(value: number, ixiyReg: Z80Register): void {
    const address = this.getIXIYAddress(ixiyReg.reg);
    this.writeMemory(address, value);
    this.opcodeCycle = 19;
  }

  private executeDDFDOpcode(isDD: boolean): void {
    const opcode = this.readMemory(this.programCounter);
    this.programCounter = (this.programCounter + 1) & 0xFFFF;
    this.increaseRReg();
    
    // DD/FD opcodes - IX/IY operations
    const reg = isDD ? this.registerIX : this.registerIY;
    const prefix = isDD ? 'DD' : 'FD';
    
    switch (opcode) {
      // POP/PUSH IX/IY
      case 0xE1: reg.reg = this.popWordOffStack(); this.opcodeCycle = 14; break;
      case 0xE5: this.pushWordOntoStack(reg.reg); this.opcodeCycle = 15; break;
      
      // LD IX/IY, nn
      case 0x21: {
        const nn = this.readWord();
        this.programCounter = (this.programCounter + 2) & 0xFFFF;
        reg.reg = nn;
        this.opcodeCycle = 14;
      } break;
      
      // CB prefix for IX/IY bit operations
      case 0xCB: this.executeDDFDCBOpcode(isDD); break;
      
      // LD IX/IY, (nn)
      case 0x2A: {
        const nn = this.readWord();
        this.programCounter = (this.programCounter + 2) & 0xFFFF;
        reg.reg = (this.readMemory((nn + 1) & 0xFFFF) << 8) | this.readMemory(nn);
        this.opcodeCycle = 20;
      } break;
      
      // LD IXH/IYH, n
      case 0x26: {
        const n = this.readMemory(this.programCounter);
        this.programCounter = (this.programCounter + 1) & 0xFFFF;
        reg.hi = n;
        this.opcodeCycle = 11;
      } break;
      
      // LD IXL/IYL, n
      case 0x2E: {
        const n = this.readMemory(this.programCounter);
        this.programCounter = (this.programCounter + 1) & 0xFFFF;
        reg.lo = n;
        this.opcodeCycle = 11;
      } break;
      
      // LD (nn), IX/IY
      case 0x22: {
        const nn = this.readWord();
        this.programCounter = (this.programCounter + 2) & 0xFFFF;
        this.writeMemory(nn, reg.reg & 0xFF);
        this.writeMemory((nn + 1) & 0xFFFF, reg.reg >> 8);
        this.opcodeCycle = 20;
      } break;
      
      // ADD IX/IY, rr
      case 0x09: this.cpu16BitAdd(reg, this.registerBC, 15); break;
      case 0x19: this.cpu16BitAdd(reg, this.registerDE, 15); break;
      case 0x29: this.cpu16BitAdd(reg, reg, 15); break;
      case 0x39: this.cpu16BitAdd(reg, this.stackPointer, 15); break;
      
      // LD r, (IX/IY+d)
      case 0x46: this.cpu8BitIXIYLoad(this.registerBC, true, reg); break;
      case 0x4E: this.cpu8BitIXIYLoad(this.registerBC, false, reg); break;
      case 0x56: this.cpu8BitIXIYLoad(this.registerDE, true, reg); break;
      case 0x5E: this.cpu8BitIXIYLoad(this.registerDE, false, reg); break;
      case 0x66: this.cpu8BitIXIYLoad(this.registerHL, true, reg); break;
      case 0x6E: this.cpu8BitIXIYLoad(this.registerHL, false, reg); break;
      case 0x7E: this.cpu8BitIXIYLoad(this.registerAF, true, reg); break;
      
      // LD (IX/IY+d), r
      case 0x70: this.cpu8BitMemIXIYLoad(this.registerBC.hi, reg); break;
      case 0x71: this.cpu8BitMemIXIYLoad(this.registerBC.lo, reg); break;
      case 0x72: this.cpu8BitMemIXIYLoad(this.registerDE.hi, reg); break;
      case 0x73: this.cpu8BitMemIXIYLoad(this.registerDE.lo, reg); break;
      case 0x74: this.cpu8BitMemIXIYLoad(this.registerHL.hi, reg); break;
      case 0x75: this.cpu8BitMemIXIYLoad(this.registerHL.lo, reg); break;
      case 0x77: this.cpu8BitMemIXIYLoad(this.registerAF.hi, reg); break;
      
      // Arithmetic/Logic with (IX/IY+d)
      case 0x86: { // ADD A, (IX/IY+d)
        const addr = this.getIXIYAddress(reg.reg);
        this.cpu8BitAdd(this.registerAF, this.readMemory(addr), 19, false, false);
      } break;
      case 0x8E: { // ADC A, (IX/IY+d)
        const addr = this.getIXIYAddress(reg.reg);
        this.cpu8BitAdd(this.registerAF, this.readMemory(addr), 19, false, true);
      } break;
      case 0x96: { // SUB (IX/IY+d)
        const addr = this.getIXIYAddress(reg.reg);
        this.cpu8BitSub(this.registerAF, this.readMemory(addr), 19, false, false);
      } break;
      case 0x9E: { // SBC A, (IX/IY+d)
        const addr = this.getIXIYAddress(reg.reg);
        this.cpu8BitSub(this.registerAF, this.readMemory(addr), 19, false, true);
      } break;
      case 0xA6: { // AND (IX/IY+d)
        const addr = this.getIXIYAddress(reg.reg);
        this.cpu8BitAnd(this.registerAF, this.readMemory(addr), 19, false);
      } break;
      case 0xAE: { // XOR (IX/IY+d)
        const addr = this.getIXIYAddress(reg.reg);
        this.cpu8BitXor(this.registerAF, this.readMemory(addr), 19, false);
      } break;
      case 0xB6: { // OR (IX/IY+d)
        const addr = this.getIXIYAddress(reg.reg);
        this.cpu8BitOr(this.registerAF, this.readMemory(addr), 19, false);
      } break;
      case 0xBE: { // CP (IX/IY+d)
        const addr = this.getIXIYAddress(reg.reg);
        this.cpu8BitCompare(this.readMemory(addr), 19, false);
      } break;
      
      // INC/DEC (IX/IY+d)
      case 0x34: { // INC (IX/IY+d)
        const addr = this.getIXIYAddress(reg.reg);
        const before = this.readMemory(addr);
        const result = (before + 1) & 0xFF;
        this.writeMemory(addr, result);
        this.opcodeCycle = 23;
        if (result === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
        if ((before & 0xF) === 0xF) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_H);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
        if (this.testBit(result, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
        if (before === 127) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
      } break;
      case 0x35: { // DEC (IX/IY+d)
        const addr = this.getIXIYAddress(reg.reg);
        const before = this.readMemory(addr);
        const result = (before - 1) & 0xFF;
        this.writeMemory(addr, result);
        this.opcodeCycle = 23;
        if (result === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
        this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_N);
        if ((before & 0x0F) === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_H);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
        if (this.testBit(result, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
        if (before === 0x80) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
      } break;
      
      // INC/DEC IX/IY
      case 0x23: this.cpu16BitInc(reg, 10); break;
      case 0x2B: this.cpu16BitDec(reg, 10); break;
      
      // INC/DEC IXH/IYH, IXL/IYL
      case 0x24: this.cpu8BitInc(reg, true, 8); break;
      case 0x25: this.cpu8BitDec(reg, true, 8); break;
      case 0x2C: this.cpu8BitInc(reg, false, 8); break;
      case 0x2D: this.cpu8BitDec(reg, false, 8); break;
      
      // LD r, IXH/IYH or IXL/IYL
      case 0x44: this.registerBC.hi = reg.hi; this.opcodeCycle = 8; break;
      case 0x45: this.registerBC.hi = reg.lo; this.opcodeCycle = 8; break;
      case 0x4C: this.registerBC.lo = reg.hi; this.opcodeCycle = 8; break;
      case 0x4D: this.registerBC.lo = reg.lo; this.opcodeCycle = 8; break;
      case 0x54: this.registerDE.hi = reg.hi; this.opcodeCycle = 8; break;
      case 0x55: this.registerDE.hi = reg.lo; this.opcodeCycle = 8; break;
      case 0x5C: this.registerDE.lo = reg.hi; this.opcodeCycle = 8; break;
      case 0x5D: this.registerDE.lo = reg.lo; this.opcodeCycle = 8; break;
      case 0x64: reg.hi = reg.hi; this.opcodeCycle = 8; break;
      case 0x65: reg.hi = reg.lo; this.opcodeCycle = 8; break;
      case 0x6C: reg.lo = reg.hi; this.opcodeCycle = 8; break;
      case 0x6D: reg.lo = reg.lo; this.opcodeCycle = 8; break;
      case 0x7C: this.registerAF.hi = reg.hi; this.opcodeCycle = 8; break;
      case 0x7D: this.registerAF.hi = reg.lo; this.opcodeCycle = 8; break;
      
      // Arithmetic with IXH/IYH, IXL/IYL
      case 0x84: this.cpu8BitAdd(this.registerAF, reg.hi, 8, false, false); break;
      case 0x85: this.cpu8BitAdd(this.registerAF, reg.lo, 8, false, false); break;
      case 0x8C: this.cpu8BitAdd(this.registerAF, reg.hi, 8, false, true); break;
      case 0x8D: this.cpu8BitAdd(this.registerAF, reg.lo, 8, false, true); break;
      case 0x94: this.cpu8BitSub(this.registerAF, reg.hi, 8, false, false); break;
      case 0x95: this.cpu8BitSub(this.registerAF, reg.lo, 8, false, false); break;
      case 0x9C: this.cpu8BitSub(this.registerAF, reg.hi, 8, false, true); break;
      case 0x9D: this.cpu8BitSub(this.registerAF, reg.lo, 8, false, true); break;
      case 0xA4: this.cpu8BitAnd(this.registerAF, reg.hi, 8, false); break;
      case 0xA5: this.cpu8BitAnd(this.registerAF, reg.lo, 8, false); break;
      case 0xAC: this.cpu8BitXor(this.registerAF, reg.hi, 8, false); break;
      case 0xAD: this.cpu8BitXor(this.registerAF, reg.lo, 8, false); break;
      case 0xB4: this.cpu8BitOr(this.registerAF, reg.hi, 8, false); break;
      case 0xB5: this.cpu8BitOr(this.registerAF, reg.lo, 8, false); break;
      case 0xBC: this.cpu8BitCompare(reg.hi, 8, false); break;
      case 0xBD: this.cpu8BitCompare(reg.lo, 8, false); break;
      
      // Regular register loads (not affected by IX/IY)
      case 0x40: this.registerBC.hi = this.registerBC.hi; this.opcodeCycle = 8; break;
      case 0x41: this.registerBC.hi = this.registerBC.lo; this.opcodeCycle = 8; break;
      case 0x42: this.registerBC.hi = this.registerDE.hi; this.opcodeCycle = 8; break;
      case 0x43: this.registerBC.hi = this.registerDE.lo; this.opcodeCycle = 8; break;
      case 0x47: this.registerBC.hi = this.registerAF.hi; this.opcodeCycle = 8; break;
      case 0x48: this.registerBC.lo = this.registerBC.hi; this.opcodeCycle = 8; break;
      case 0x49: this.registerBC.lo = this.registerBC.lo; this.opcodeCycle = 8; break;
      case 0x4A: this.registerBC.lo = this.registerDE.hi; this.opcodeCycle = 8; break;
      case 0x4B: this.registerBC.lo = this.registerDE.lo; this.opcodeCycle = 8; break;
      case 0x4F: this.registerBC.lo = this.registerAF.hi; this.opcodeCycle = 8; break;
      case 0x50: this.registerDE.hi = this.registerBC.hi; this.opcodeCycle = 8; break;
      case 0x51: this.registerDE.hi = this.registerBC.lo; this.opcodeCycle = 8; break;
      case 0x52: this.registerDE.hi = this.registerDE.hi; this.opcodeCycle = 8; break;
      case 0x53: this.registerDE.hi = this.registerDE.lo; this.opcodeCycle = 8; break;
      case 0x57: this.registerDE.hi = this.registerAF.hi; this.opcodeCycle = 8; break;
      case 0x58: this.registerDE.lo = this.registerBC.hi; this.opcodeCycle = 8; break;
      case 0x59: this.registerDE.lo = this.registerBC.lo; this.opcodeCycle = 8; break;
      case 0x5A: this.registerDE.lo = this.registerDE.hi; this.opcodeCycle = 8; break;
      case 0x5B: this.registerDE.lo = this.registerDE.lo; this.opcodeCycle = 8; break;
      case 0x5F: this.registerDE.lo = this.registerAF.hi; this.opcodeCycle = 8; break;
      case 0x60: reg.hi = this.registerBC.hi; this.opcodeCycle = 8; break;
      case 0x61: reg.hi = this.registerBC.lo; this.opcodeCycle = 8; break;
      case 0x62: reg.hi = this.registerDE.hi; this.opcodeCycle = 8; break;
      case 0x63: reg.hi = this.registerDE.lo; this.opcodeCycle = 8; break;
      case 0x67: reg.hi = this.registerAF.hi; this.opcodeCycle = 8; break;
      case 0x68: reg.lo = this.registerBC.hi; this.opcodeCycle = 8; break;
      case 0x69: reg.lo = this.registerBC.lo; this.opcodeCycle = 8; break;
      case 0x6A: reg.lo = this.registerDE.hi; this.opcodeCycle = 8; break;
      case 0x6B: reg.lo = this.registerDE.lo; this.opcodeCycle = 8; break;
      case 0x6F: reg.lo = this.registerAF.hi; this.opcodeCycle = 8; break;
      case 0x78: this.registerAF.hi = this.registerBC.hi; this.opcodeCycle = 8; break;
      case 0x79: this.registerAF.hi = this.registerBC.lo; this.opcodeCycle = 8; break;
      case 0x7A: this.registerAF.hi = this.registerDE.hi; this.opcodeCycle = 8; break;
      case 0x7B: this.registerAF.hi = this.registerDE.lo; this.opcodeCycle = 8; break;
      case 0x7F: this.registerAF.hi = this.registerAF.hi; this.opcodeCycle = 8; break;
      
      // LD (IX/IY+d), n
      case 0x36: {
        const addr = this.getIXIYAddress(reg.reg);
        const n = this.readMemory(this.programCounter);
        this.programCounter = (this.programCounter + 1) & 0xFFFF;
        this.writeMemory(addr, n);
        this.opcodeCycle = 19;
      } break;
      
      // EX (SP), IX/IY
      case 0xE3: {
        const nhi = this.readMemory((this.stackPointer.reg + 1) & 0xFFFF);
        const nlo = this.readMemory(this.stackPointer.reg);
        const h = reg.hi;
        const l = reg.lo;
        reg.hi = nhi;
        reg.lo = nlo;
        this.writeMemory((this.stackPointer.reg + 1) & 0xFFFF, h);
        this.writeMemory(this.stackPointer.reg, l);
        this.opcodeCycle = 23;
      } break;
      
      // JP (IX/IY)
      case 0xE9: this.programCounter = reg.reg; this.opcodeCycle = 8; break;
      
      // LD SP, IX/IY
      case 0xF9: this.stackPointer.reg = reg.reg; this.opcodeCycle = 10; break;
      
      default:
        // Unimplemented DD/FD opcode
        this.opcodeCycle = 8;
        break;
    }
  }

  private executeDDFDCBOpcode(isDD: boolean): void {
    // Read signed displacement first
    const displacement = this.readMemory(this.programCounter) > 127 
      ? this.readMemory(this.programCounter) - 256 
      : this.readMemory(this.programCounter);
    this.programCounter = (this.programCounter + 1) & 0xFFFF;
    
    // Read opcode
    const opcode = this.readMemory(this.programCounter);
    this.programCounter = (this.programCounter + 1) & 0xFFFF;
    
    const reg = isDD ? this.registerIX : this.registerIY;
    const address = (reg.reg + displacement) & 0xFFFF;
    
    switch (opcode) {
      // RLC operations (0x00-0x07)
      case 0x00: this.cpuDDFD_RLC(this.registerBC, true, reg.reg, displacement); break;
      case 0x01: this.cpuDDFD_RLC(this.registerBC, false, reg.reg, displacement); break;
      case 0x02: this.cpuDDFD_RLC(this.registerDE, true, reg.reg, displacement); break;
      case 0x03: this.cpuDDFD_RLC(this.registerDE, false, reg.reg, displacement); break;
      case 0x04: this.cpuDDFD_RLC(this.registerHL, true, reg.reg, displacement); break;
      case 0x05: this.cpuDDFD_RLC(this.registerHL, false, reg.reg, displacement); break;
      case 0x06: { // RLC (IX/IY+d) - memory only
        let value = this.readMemory(address);
        if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);
        value = ((value << 1) & 0xFE) | (this.testBit(this.registerAF.lo, FLAG_C) ? 1 : 0);
        this.writeMemory(address, value);
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
        if (value === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
        if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
        if (this.calculateParity(value)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
        this.opcodeCycle = 23;
        break;
      }
      case 0x07: this.cpuDDFD_RLC(this.registerAF, true, reg.reg, displacement); break;
      
      // RRC operations (0x08-0x0F)
      case 0x08: this.cpuDDFD_RRC(this.registerBC, true, reg.reg, displacement); break;
      case 0x09: this.cpuDDFD_RRC(this.registerBC, false, reg.reg, displacement); break;
      case 0x0A: this.cpuDDFD_RRC(this.registerDE, true, reg.reg, displacement); break;
      case 0x0B: this.cpuDDFD_RRC(this.registerDE, false, reg.reg, displacement); break;
      case 0x0C: this.cpuDDFD_RRC(this.registerHL, true, reg.reg, displacement); break;
      case 0x0D: this.cpuDDFD_RRC(this.registerHL, false, reg.reg, displacement); break;
      case 0x0E: { // RRC (IX/IY+d) - memory only
        let value = this.readMemory(address);
        if (this.testBit(value, 0)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);
        value = (value >> 1) | (this.testBit(this.registerAF.lo, FLAG_C) ? 0x80 : 0);
        this.writeMemory(address, value);
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
        if (value === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
        if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
        if (this.calculateParity(value)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
        this.opcodeCycle = 23;
        break;
      }
      case 0x0F: this.cpuDDFD_RRC(this.registerAF, true, reg.reg, displacement); break;
      
      // RL operations (0x10-0x17)
      case 0x10: this.cpuDDFD_RL(this.registerBC, true, reg.reg, displacement); break;
      case 0x11: this.cpuDDFD_RL(this.registerBC, false, reg.reg, displacement); break;
      case 0x12: this.cpuDDFD_RL(this.registerDE, true, reg.reg, displacement); break;
      case 0x13: this.cpuDDFD_RL(this.registerDE, false, reg.reg, displacement); break;
      case 0x14: this.cpuDDFD_RL(this.registerHL, true, reg.reg, displacement); break;
      case 0x15: this.cpuDDFD_RL(this.registerHL, false, reg.reg, displacement); break;
      case 0x16: { // RL (IX/IY+d) - memory only
        let value = this.readMemory(address);
        const oldCarry = this.testBit(this.registerAF.lo, FLAG_C) ? 1 : 0;
        if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);
        value = ((value << 1) & 0xFE) | oldCarry;
        this.writeMemory(address, value);
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
        if (value === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
        if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
        if (this.calculateParity(value)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
        this.opcodeCycle = 23;
        break;
      }
      case 0x17: this.cpuDDFD_RL(this.registerAF, true, reg.reg, displacement); break;
      
      // RR operations (0x18-0x1F)
      case 0x18: this.cpuDDFD_RR(this.registerBC, true, reg.reg, displacement); break;
      case 0x19: this.cpuDDFD_RR(this.registerBC, false, reg.reg, displacement); break;
      case 0x1A: this.cpuDDFD_RR(this.registerDE, true, reg.reg, displacement); break;
      case 0x1B: this.cpuDDFD_RR(this.registerDE, false, reg.reg, displacement); break;
      case 0x1C: this.cpuDDFD_RR(this.registerHL, true, reg.reg, displacement); break;
      case 0x1D: this.cpuDDFD_RR(this.registerHL, false, reg.reg, displacement); break;
      case 0x1E: { // RR (IX/IY+d) - memory only
        let value = this.readMemory(address);
        const oldCarry = this.testBit(this.registerAF.lo, FLAG_C) ? 0x80 : 0;
        if (this.testBit(value, 0)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);
        value = (value >> 1) | oldCarry;
        this.writeMemory(address, value);
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
        if (value === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
        if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
        if (this.calculateParity(value)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
        this.opcodeCycle = 23;
        break;
      }
      case 0x1F: this.cpuDDFD_RR(this.registerAF, true, reg.reg, displacement); break;
      
      // SLA operations (0x20-0x27)
      case 0x20: this.cpuDDFD_SLA(this.registerBC, true, reg.reg, displacement); break;
      case 0x21: this.cpuDDFD_SLA(this.registerBC, false, reg.reg, displacement); break;
      case 0x22: this.cpuDDFD_SLA(this.registerDE, true, reg.reg, displacement); break;
      case 0x23: this.cpuDDFD_SLA(this.registerDE, false, reg.reg, displacement); break;
      case 0x24: this.cpuDDFD_SLA(this.registerHL, true, reg.reg, displacement); break;
      case 0x25: this.cpuDDFD_SLA(this.registerHL, false, reg.reg, displacement); break;
      case 0x26: { // SLA (IX/IY+d) - memory only
        let value = this.readMemory(address);
        if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);
        value = (value << 1) & 0xFE;
        this.writeMemory(address, value);
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
        if (value === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
        if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
        if (this.calculateParity(value)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
        this.opcodeCycle = 23;
        break;
      }
      case 0x27: this.cpuDDFD_SLA(this.registerAF, true, reg.reg, displacement); break;
      
      // SRA operations (0x28-0x2F)
      case 0x28: this.cpuDDFD_SRA(this.registerBC, true, reg.reg, displacement); break;
      case 0x29: this.cpuDDFD_SRA(this.registerBC, false, reg.reg, displacement); break;
      case 0x2A: this.cpuDDFD_SRA(this.registerDE, true, reg.reg, displacement); break;
      case 0x2B: this.cpuDDFD_SRA(this.registerDE, false, reg.reg, displacement); break;
      case 0x2C: this.cpuDDFD_SRA(this.registerHL, true, reg.reg, displacement); break;
      case 0x2D: this.cpuDDFD_SRA(this.registerHL, false, reg.reg, displacement); break;
      case 0x2E: { // SRA (IX/IY+d) - memory only
        let value = this.readMemory(address);
        const bit7 = value & 0x80;
        if (this.testBit(value, 0)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);
        value = (value >> 1) | bit7;
        this.writeMemory(address, value);
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
        if (value === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
        if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
        if (this.calculateParity(value)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
        this.opcodeCycle = 23;
        break;
      }
      case 0x2F: this.cpuDDFD_SRA(this.registerAF, true, reg.reg, displacement); break;
      
      // SLL operations (0x30-0x37)
      case 0x30: this.cpuDDFD_SLL(this.registerBC, true, reg.reg, displacement); break;
      case 0x31: this.cpuDDFD_SLL(this.registerBC, false, reg.reg, displacement); break;
      case 0x32: this.cpuDDFD_SLL(this.registerDE, true, reg.reg, displacement); break;
      case 0x33: this.cpuDDFD_SLL(this.registerDE, false, reg.reg, displacement); break;
      case 0x34: this.cpuDDFD_SLL(this.registerHL, true, reg.reg, displacement); break;
      case 0x35: this.cpuDDFD_SLL(this.registerHL, false, reg.reg, displacement); break;
      case 0x36: { // SLL (IX/IY+d) - memory only
        let value = this.readMemory(address);
        if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);
        value = ((value << 1) & 0xFE) | 0x01;
        this.writeMemory(address, value);
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
        if (value === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
        if (this.testBit(value, 7)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_S);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
        if (this.calculateParity(value)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
        this.opcodeCycle = 23;
        break;
      }
      case 0x37: this.cpuDDFD_SLL(this.registerAF, true, reg.reg, displacement); break;
      
      // SRL operations (0x38-0x3F)
      case 0x38: this.cpuDDFD_SRL(this.registerBC, true, reg.reg, displacement); break;
      case 0x39: this.cpuDDFD_SRL(this.registerBC, false, reg.reg, displacement); break;
      case 0x3A: this.cpuDDFD_SRL(this.registerDE, true, reg.reg, displacement); break;
      case 0x3B: this.cpuDDFD_SRL(this.registerDE, false, reg.reg, displacement); break;
      case 0x3C: this.cpuDDFD_SRL(this.registerHL, true, reg.reg, displacement); break;
      case 0x3D: this.cpuDDFD_SRL(this.registerHL, false, reg.reg, displacement); break;
      case 0x3E: { // SRL (IX/IY+d) - memory only
        let value = this.readMemory(address);
        if (this.testBit(value, 0)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_C);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_C);
        value = value >> 1;
        this.writeMemory(address, value);
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_H);
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
        if (value === 0) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_S);
        if (this.calculateParity(value)) this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
        else this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
        this.opcodeCycle = 23;
        break;
      }
      case 0x3F: this.cpuDDFD_SRL(this.registerAF, true, reg.reg, displacement); break;
      
      // BIT operations (0x40-0x7F) - Test bit 0-7
      // Bit 0
      case 0x40: case 0x41: case 0x42: case 0x43: case 0x44: case 0x45: case 0x47:
      case 0x48: case 0x49: case 0x4A: case 0x4B: case 0x4C: case 0x4D: case 0x4F:
      case 0x50: case 0x51: case 0x52: case 0x53: case 0x54: case 0x55: case 0x57:
      case 0x58: case 0x59: case 0x5A: case 0x5B: case 0x5C: case 0x5D: case 0x5F:
      case 0x60: case 0x61: case 0x62: case 0x63: case 0x64: case 0x65: case 0x67:
      case 0x68: case 0x69: case 0x6A: case 0x6B: case 0x6C: case 0x6D: case 0x6F:
      case 0x70: case 0x71: case 0x72: case 0x73: case 0x74: case 0x75: case 0x77:
      case 0x78: case 0x79: case 0x7A: case 0x7B: case 0x7C: case 0x7D: case 0x7F:
        this.cpuDDFD_TestBit(reg.reg, displacement, (opcode - 0x40) >> 3);
        this.opcodeCycle = 20;
        break;
      
      // Memory BIT operations
      case 0x46: case 0x4E: case 0x56: case 0x5E: case 0x66: case 0x6E: case 0x76: case 0x7E: {
        const value = this.readMemory(address);
        const bit = (opcode - 0x46) >> 3;
        const result = this.testBit(value, bit);
        if (result) this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_Z);
        else this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_Z);
        this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_H);
        this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_N);
        if (result) this.registerAF.lo = this.bitReset(this.registerAF.lo, FLAG_PV);
        else this.registerAF.lo = this.bitSet(this.registerAF.lo, FLAG_PV);
        this.opcodeCycle = 20;
        break;
      }
      
      // RES operations (0x80-0xBF) - Reset bit 0-7
      case 0x80: case 0x81: case 0x82: case 0x83: case 0x84: case 0x85: case 0x87:
      case 0x88: case 0x89: case 0x8A: case 0x8B: case 0x8C: case 0x8D: case 0x8F:
      case 0x90: case 0x91: case 0x92: case 0x93: case 0x94: case 0x95: case 0x97:
      case 0x98: case 0x99: case 0x9A: case 0x9B: case 0x9C: case 0x9D: case 0x9F:
      case 0xA0: case 0xA1: case 0xA2: case 0xA3: case 0xA4: case 0xA5: case 0xA7:
      case 0xA8: case 0xA9: case 0xAA: case 0xAB: case 0xAC: case 0xAD: case 0xAF:
      case 0xB0: case 0xB1: case 0xB2: case 0xB3: case 0xB4: case 0xB5: case 0xB7:
      case 0xB8: case 0xB9: case 0xBA: case 0xBB: case 0xBC: case 0xBD: case 0xBF: {
        const bit = (opcode - 0x80) >> 3;
        let value = this.readMemory(address);
        value = this.bitReset(value, bit);
        
        // Store result in target register based on last 3 bits
        const regIndex = opcode & 0x07;
        switch (regIndex) {
          case 0: this.registerBC.hi = value; break;
          case 1: this.registerBC.lo = value; break;
          case 2: this.registerDE.hi = value; break;
          case 3: this.registerDE.lo = value; break;
          case 4: this.registerHL.hi = value; break;
          case 5: this.registerHL.lo = value; break;
          case 7: this.registerAF.hi = value; break;
        }
        this.writeMemory(address, value);
        this.opcodeCycle = 23;
        break;
      }
      
      // Memory RES operations
      case 0x86: case 0x8E: case 0x96: case 0x9E: case 0xA6: case 0xAE: case 0xB6: case 0xBE: {
        const bit = (opcode - 0x86) >> 3;
        let value = this.readMemory(address);
        value = this.bitReset(value, bit);
        this.writeMemory(address, value);
        this.opcodeCycle = 23;
        break;
      }
      
      // SET operations (0xC0-0xFF) - Set bit 0-7
      case 0xC0: case 0xC1: case 0xC2: case 0xC3: case 0xC4: case 0xC5: case 0xC7:
      case 0xC8: case 0xC9: case 0xCA: case 0xCB: case 0xCC: case 0xCD: case 0xCF:
      case 0xD0: case 0xD1: case 0xD2: case 0xD3: case 0xD4: case 0xD5: case 0xD7:
      case 0xD8: case 0xD9: case 0xDA: case 0xDB: case 0xDC: case 0xDD: case 0xDF:
      case 0xE0: case 0xE1: case 0xE2: case 0xE3: case 0xE4: case 0xE5: case 0xE7:
      case 0xE8: case 0xE9: case 0xEA: case 0xEB: case 0xEC: case 0xED: case 0xEF:
      case 0xF0: case 0xF1: case 0xF2: case 0xF3: case 0xF4: case 0xF5: case 0xF7:
      case 0xF8: case 0xF9: case 0xFA: case 0xFB: case 0xFC: case 0xFD: case 0xFF: {
        const bit = (opcode - 0xC0) >> 3;
        let value = this.readMemory(address);
        value = this.bitSet(value, bit);
        
        // Store result in target register based on last 3 bits
        const regIndex = opcode & 0x07;
        switch (regIndex) {
          case 0: this.registerBC.hi = value; break;
          case 1: this.registerBC.lo = value; break;
          case 2: this.registerDE.hi = value; break;
          case 3: this.registerDE.lo = value; break;
          case 4: this.registerHL.hi = value; break;
          case 5: this.registerHL.lo = value; break;
          case 7: this.registerAF.hi = value; break;
        }
        this.writeMemory(address, value);
        this.opcodeCycle = 23;
        break;
      }
      
      // Memory SET operations
      case 0xC6: case 0xCE: case 0xD6: case 0xDE: case 0xE6: case 0xEE: case 0xF6: case 0xFE: {
        const bit = (opcode - 0xC6) >> 3;
        let value = this.readMemory(address);
        value = this.bitSet(value, bit);
        this.writeMemory(address, value);
        this.opcodeCycle = 23;
        break;
      }
      
      default:
        // Unimplemented DDFDCB opcode
        this.opcodeCycle = 23;
        break;
    }
  }

  public pushWordOntoStack(word: number): void {
    const hi = (word >> 8) & 0xFF;
    const lo = word & 0xFF;
    this.stackPointer.reg = (this.stackPointer.reg - 1) & 0xFFFF;
    this.writeMemory(this.stackPointer.reg, hi);
    this.stackPointer.reg = (this.stackPointer.reg - 1) & 0xFFFF;
    this.writeMemory(this.stackPointer.reg, lo);
  }
  
  public popWordOffStack(): number {
    const lo = this.readMemory(this.stackPointer.reg);
    const hi = this.readMemory((this.stackPointer.reg + 1) & 0xFFFF);
    this.stackPointer.reg = (this.stackPointer.reg + 2) & 0xFFFF;
    return (hi << 8) | lo;
  }
  
  public triggerNMI(): void {
    if (!this.NMIServicing) {
      this._NMI = true;
    }
  }
  
  public triggerInterrupt(): void {
    if (this.IFF1) {
      this.halted = false;
      
      if (this.interruptMode === 1) {
        this.IFF1 = false;
        this.IFF2 = false;
        this.pushWordOntoStack(this.programCounter);
        this.programCounter = 0x38;
      }
    }
  }
  
  public isHalted(): boolean {
    return this.halted;
  }
  
  public getProgramCounter(): number {
    return this.programCounter;
  }
  
  public getIFF1(): boolean {
    return this.IFF1;
  }

  public getIFF2(): boolean {
    return this.IFF2;
  }

  public getNMIServicing(): boolean {
    return this.NMIServicing;
  }

  public getNMI(): boolean {
    return this._NMI;
  }

  public setNMI(value: boolean): void {
    this._NMI = value;
  }

  public setNMIServicing(value: boolean): void {
    this.NMIServicing = value;
  }

  public getInterruptMode(): number {
    return this.interruptMode;
  }

  public setIFF1(value: boolean): void {
    this.IFF1 = value;
  }

  public setIFF2(value: boolean): void {
    this.IFF2 = value;
  }

  public setHalted(value: boolean): void {
    this.halted = value;
  }

  public increaseRRegPublic(): void {
    this.increaseRReg();
  }

  public setProgramCounter(value: number): void {
    this.programCounter = value & 0xFFFF;
  }

  public getState(): any {
    return {
      registerAF: this.registerAF.reg,
      registerBC: this.registerBC.reg,
      registerDE: this.registerDE.reg,
      registerHL: this.registerHL.reg,
      registerAFPrime: this.registerAFPrime.reg,
      registerBCPrime: this.registerBCPrime.reg,
      registerDEPrime: this.registerDEPrime.reg,
      registerHLPrime: this.registerHLPrime.reg,
      registerIX: this.registerIX.reg,
      registerIY: this.registerIY.reg,
      registerI: this.registerI,
      registerR: this.registerR,
      stackPointer: this.stackPointer.reg,
      programCounter: this.programCounter,
      halted: this.halted,
      IFF1: this.IFF1,
      IFF2: this.IFF2,
      interruptMode: this.interruptMode,
      NMI: this._NMI,
      NMIServicing: this.NMIServicing,
      EIPending: this.EIPending,
    };
  }

  public setState(state: any): void {
    this.registerAF.reg = state.registerAF;
    this.registerBC.reg = state.registerBC;
    this.registerDE.reg = state.registerDE;
    this.registerHL.reg = state.registerHL;
    this.registerAFPrime.reg = state.registerAFPrime;
    this.registerBCPrime.reg = state.registerBCPrime;
    this.registerDEPrime.reg = state.registerDEPrime;
    this.registerHLPrime.reg = state.registerHLPrime;
    this.registerIX.reg = state.registerIX;
    this.registerIY.reg = state.registerIY;
    this.registerI = state.registerI;
    this.registerR = state.registerR;
    this.stackPointer.reg = state.stackPointer;
    this.programCounter = state.programCounter;
    this.halted = state.halted;
    this.IFF1 = state.IFF1;
    this.IFF2 = state.IFF2;
    this.interruptMode = state.interruptMode;
    this._NMI = state.NMI;
    this.NMIServicing = state.NMIServicing;
    this.EIPending = state.EIPending;
  }
}