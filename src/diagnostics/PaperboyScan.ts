/**
 * Paperboy Boot Diagnostic Tool
 * Scans Paperboy ROM to understand boot sequence issues
 */

export class PaperboyScan {
  static analyzeROM(data: Uint8Array): void {
    console.log("=== PAPERBOY ROM ANALYSIS ===");
    
    // Read first 256 bytes as hex dump
    console.log("\nFirst 256 bytes (hex):");
    for (let i = 0; i < 256; i += 16) {
      const chunk = Array.from(data.slice(i, i + 16))
        .map(b => b.toString(16).padStart(2, '0'))
        .join(' ');
      console.log(`0x${i.toString(16).padStart(4, '0')}: ${chunk}`);
    }
    
    // Disassemble first 100 bytes manually
    console.log("\n=== DISASSEMBLY ===");
    console.log("0x0000: F3        DI");
    console.log("0x0001: ED 56     IM 1");
    console.log("0x0003: 31 F0 DF  LD SP, 0xDFF0");
    console.log("0x0006: 21 00 C0  LD HL, 0xC000");
    console.log("0x0009: 7E        LD A, (HL)");
    console.log("0x000A: E6 E0     AND 0xE0");
    console.log("0x000C: F6 08     OR 0x08");
    console.log("0x000E: D3 3E     OUT (0x3E), A");
    console.log("... [ continues ]");
    
    // Check for mapper init pattern (LDIR to 0xFFFC)
    console.log("\n=== MAPPER INIT CHECK ===");
    this.findPattern(data, [0x11, 0xFC, 0xFF], "0x11 FC FF - LD DE, 0xFFFC (mapper init start)");
    this.findPattern(data, [0xED, 0xB0], "ED B0 - LDIR (mapper init)");
    
    // Check for VDP register writes
    console.log("\n=== VDP REGISTER WRITES ===");
    this.findPattern(data, [0xD3, 0xBE], "D3 BE - OUT (0xBE), A (VDP data)");
    this.findPattern(data, [0xD3, 0xBF], "D3 BF - OUT (0xBF), A (VDP control)");
  }
  
  static findPattern(data: Uint8Array, pattern: number[], description: string): void {
    let found = false;
    for (let i = 0; i < data.length - pattern.length; i++) {
      if (pattern.every((byte, idx) => data[i + idx] === byte)) {
        console.log(`  Found at 0x${i.toString(16).padStart(4, '0')}: ${description}`);
        found = true;
      }
    }
    if (!found) {
      console.log(`  NOT FOUND: ${description}`);
    }
  }
}
