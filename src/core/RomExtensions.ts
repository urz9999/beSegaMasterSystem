/**
 * ROM Extensions and Special Hardware Detection
 * Handles special cases for games requiring specific mappers or hardware
 */

export interface RomInfo {
  hasSRAM: boolean;
  mapper: 'sega' | 'codemasters' | 'korean' | 'msx';
  romSize: number;
  region: 'ntsc' | 'pal';
}

export class RomExtensions {
  /**
   * Analyze ROM and detect special features
   */
  public static analyzeROM(romData: Uint8Array): RomInfo {
    const info: RomInfo = {
      hasSRAM: false,
      mapper: 'sega',
      romSize: romData.length,
      region: 'ntsc'
    };

    // Detect mapper type
    info.mapper = this.detectMapper(romData);
    
    // Detect SRAM from header
    info.hasSRAM = this.detectSRAMFromHeader(romData);
    
    // Check known games database if header didn't indicate SRAM
    if (!info.hasSRAM) {
      const fixes = this.getKnownGameFixes(romData);
      if (fixes.hasSRAM) {
        info.hasSRAM = true;
      }
    }
    
    // Detect region
    info.region = this.detectRegion(romData);
    
    return info;
  }

  /**
   * Detect mapper type from ROM characteristics
   */
  private static detectMapper(romData: Uint8Array): 'sega' | 'codemasters' | 'korean' | 'msx' {
    // Check for CodeMasters games
    if (this.isCodeMastersROM(romData)) {
      return 'codemasters';
    }
    
    // Check for Korean mapper
    if (this.isKoreanMapper(romData)) {
      return 'korean';
    }
    
    // Check for MSX mapper
    if (this.isMSXMapper(romData)) {
      return 'msx';
    }
    
    // Default to Sega mapper
    return 'sega';
  }

  /**
   * Detect SRAM from ROM header
   */
  private static detectSRAMFromHeader(romData: Uint8Array): boolean {
    if (romData.length < 0x8000) {
      return false;
    }

    // TMR SEGA header is at address 0x7FF0-0x7FFF in ROM address space
    // Try multiple locations as the header can be in different banks
    const possibleLocations = [
      0x7FF0,                    // First 32KB
      romData.length - 0x10,     // Last 16 bytes (for some ROMs)
      0x1FF0,                    // 8KB offset (some smaller ROMs)
      0x3FF0                     // 16KB offset
    ];

    for (const headerStart of possibleLocations) {
      if (headerStart + 16 > romData.length) continue;

      const signature = String.fromCharCode(
        romData[headerStart] || 0,
        romData[headerStart + 1] || 0,
        romData[headerStart + 2] || 0,
        romData[headerStart + 3] || 0,
        romData[headerStart + 4] || 0,
        romData[headerStart + 5] || 0,
        romData[headerStart + 6] || 0,
        romData[headerStart + 7] || 0
      );
      
      console.log(`Checking header at 0x${headerStart.toString(16).toUpperCase()}:`, {
        signature,
        features: `0x${(romData[headerStart + 15] || 0).toString(16).padStart(2, '0').toUpperCase()}`
      });
      
      if (signature.includes('TMR SEGA')) {
        // Check bits in the features byte at offset+15
        const features = romData[headerStart + 15] || 0;
        const checksum = (romData[headerStart + 10] || 0) | ((romData[headerStart + 11] || 0) << 8);
        
        console.log(`✓ Found TMR SEGA header!`, {
          features: `0x${features.toString(16).padStart(2, '0').toUpperCase()}`,
          binary: features.toString(2).padStart(8, '0'),
          checksum: `0x${checksum.toString(16).padStart(4, '0').toUpperCase()}`,
          'bit 3 (SRAM?)': (features & 0x08) !== 0,
          'bit 4 (RAM)': (features & 0x10) !== 0,
          'bit 6 (Export)': (features & 0x40) !== 0,
          'bit 7 (Region)': (features & 0x80) !== 0
        });
        
        // Bit 4 indicates battery-backed RAM according to SMS Power docs
        // But some games may use bit 3, so check both
        const hasRAM = (features & 0x10) !== 0 || (features & 0x08) !== 0;
        return hasRAM;
      }
    }
    
    console.log('No TMR SEGA header found');
    return false;
  }

  /**
   * Detect region from ROM
   */
  private static detectRegion(romData: Uint8Array): 'ntsc' | 'pal' {
    // Skip header if present
    let offset = 0;
    const endPos = romData.length % 0x4000;
    if (endPos === 512 || endPos === 64) {
      offset = endPos;
    }

    // Check region code at 0x7FFF
    const headerStart = 0x7FF0 + offset;
    if (headerStart + 16 <= romData.length) {
      const regionByte = romData[headerStart + 15] || 0;
      // Bits 6-7 indicate region: 3=SMS Japan, 4=SMS Export, 5=GG Japan, 6=GG Export, 7=GG International
      const regionCode = (regionByte >> 4) & 0x0F;
      // SMS Export (4) is typically NTSC (USA), others vary
      return (regionCode === 6 || regionCode === 7) ? 'pal' : 'ntsc';
    }
    
    return 'ntsc'; // Default
  }

  /**
   * Check if ROM uses CodeMasters mapper
   */
  private static isCodeMastersROM(romData: Uint8Array): boolean {
    // CodeMasters games have a specific checksum at 0x7FE6-0x7FE9
    if (romData.length < 0x7FEA) return false;
    
    let checksum = ((romData[0x7FE7] || 0) << 8) | (romData[0x7FE6] || 0);
    if (checksum === 0) return false;
    
    const compute = (0x10000 - checksum) & 0xFFFF;
    const answer = ((romData[0x7FE9] || 0) << 8) | (romData[0x7FE8] || 0);
    
    return compute === answer;
  }

  /**
   * Check if ROM uses Korean mapper
   */
  private static isKoreanMapper(_romData: Uint8Array): boolean {
    // Korean ROMs typically have specific signatures
    // This is a simplified check
    return false; // TODO: Add proper detection
  }

  /**
   * Check if ROM uses MSX mapper
   */
  private static isMSXMapper(_romData: Uint8Array): boolean {
    // MSX mapper detection
    // This is a simplified check
    return false; // TODO: Add proper detection
  }

  /**
   * Get list of known problematic games and their fixes
   */
  public static getKnownGameFixes(romData: Uint8Array): { [key: string]: any } {
    const fixes: { [key: string]: any } = {};
    
    // Calculate checksum from TMR SEGA header if present
    const headerPos = 0x7FF0;
    if (romData.length > headerPos + 11) {
      const checksum = (romData[headerPos + 10] || 0) | ((romData[headerPos + 11] || 0) << 8);
      
      // Known games that need SRAM but don't declare it in header
      const knownSRAMGames: { [key: number]: string } = {
        0x16E2: 'Wonder Boy III: The Dragon\'s Trap',
        0x6A50: 'Phantasy Star',
        // Add more as needed
      };
      
      if (knownSRAMGames[checksum]) {
        console.log(`Known SRAM game detected: ${knownSRAMGames[checksum]} (checksum: 0x${checksum.toString(16).toUpperCase()})`);
        fixes.hasSRAM = true;
      }
    }
    
    return fixes;
  }
}
