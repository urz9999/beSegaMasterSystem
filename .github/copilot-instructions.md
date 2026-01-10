# Copilot Instructions for Sega Master System Emulator

## Project Overview
- This is a cycle-accurate Sega Master System emulator written in TypeScript for the browser.
- Major components are in `src/core/`: `Z80.ts` (CPU), `VDP.ts` (Video), `PSG.ts` (Audio), `Input.ts` (Controller), and `Emulator.ts` (orchestrator).
- UI and entry point logic are in `src/main.ts` and `src/ui/`.
- ROM files are loaded via the browser UI; see `roms/` for examples.

## Architecture & Data Flow
- The `Emulator` class coordinates CPU, video, audio, input, and memory mapping.
- Each hardware subsystem is implemented as a dedicated class with internal state and update methods.
- Video rendering uses an offscreen canvas for performance; see `main.ts` for UI-to-emulator wiring.
- Save/load state and controller input are handled via UI elements and mapped to emulator methods.
- ROM banking and mappers (Sega, Codemasters) are supported in memory logic.

## Developer Workflows
- **Build:** `npm run build` (TypeScript + Vite)
- **Dev server:** `npm run dev` (hot reload via Vite)
- **Type checking:** `npm run type-check`
- **Preview:** `npm run preview` (serves built app)
- **SCSS:** Styles are in `src/ui/styles.scss`, compiled via Vite config.
- **Manual chunking:** Vite config splits core emulator files into a separate chunk for performance.

## Project-Specific Conventions
- TypeScript strict mode is enabled; follow strict typing and avoid unused parameters.
- Path aliases: use `@core/` for core modules, `@/` for general `src/` imports (see `vite.config.ts` and `tsconfig.json`).
- All hardware emulation logic is encapsulated in classes; avoid global state.
- UI events are mapped to emulator methods via DOM element IDs (see `main.ts`).
- Use `JSZip` for ROM decompression if needed.

## Integration Points & Dependencies
- External: `jszip` for ROM file handling, `sass-embedded` for SCSS, Vite for build/dev.
- No backend/server code; all logic runs in-browser.
- ROMs must be `.sms` format; loaded via UI file input.

## Examples & Patterns
- To add a new hardware feature, create a class in `src/core/` and wire it in `Emulator.ts`.
- UI changes should be reflected in `src/ui/index.html` and handled in `main.ts`.
- For new video filters, extend `src/filters/VideoFilters.ts` and update filter selection logic in `main.ts`.

## Key Files
- `src/core/Emulator.ts`: Main orchestrator, entry for all subsystems
- `src/core/Z80.ts`: CPU emulation
- `src/core/VDP.ts`: Video rendering
- `src/core/PSG.ts`: Audio generation
- `src/main.ts`: UI logic, emulator lifecycle
- `vite.config.ts`: Build config, chunking, path aliases
- `package.json`: Scripts, dependencies
- `README.md`: Quickstart and usage

## Reference for solving z80 and VCP issues
The core examples used to make this emulator are inside the TMP\srcs folder. This is the Meka Emulator that you can also find information about here: https://github.com/ocornut/meka.
The basic concept is to use this code as a reference to correct and improve our emulator to load and play rom that now as problems like the ones in the ROm that need to be fixed section just below.

Apart from using logs or something similar to try and make the rom compatibles, my suggestion would be to inspect files from the MEKA solution and adapt the code in typescript to be a replica of the meka cpp files whenever possible, also use all the Codes*.h in Z80MaRAT directory to see if something is missing or wrong in our implementation as well as searching in the tables.h and all the Z80*.h and .cpp files.

Use also these sites as references for opcodes and way to design a correct Z80 + VDP emulator:
- https://www.smspower.org/Development/Mappers for how mappers works on the sega master system
- https://www.smspower.org/Development general page where all the other pages resides and gives you way to test and understand how master system works
- https://segaretro.org/Sega_Master_System/Technical_specifications tech specifications

## Rom that need to be fixed
- Paperboy: 🔴 ROOT CAUSE FOUND - Never writes to VRAM, graphics data never loads. VDP writeDataPort() is never called during boot/gameplay. Game code gets stuck before reaching graphics loader code. CPU executes boot correctly, VDP registers set, but game stalls before copying graphics to VRAM. Needs Z80 execution trace to find where boot code halts.
- Strider: May be fixed with VDP interrupt fix (was hanging on HALT at boot)
- Ultima 4: May be fixed with VDP interrupt fix (was hanging on HALT at boot)
- Wonder Boy III the dragon's trap: Can go past initialization of the rom, only black screen and no sound/visual or input is working.
- Rastan: the trademark and copyright font and garbled as well as the push start button and the intermission, the game however runs fine
- Phantasy Star: can't use the in game save feature, maybe we need to implement something for the battery save?
- Aleste: the main screen seems working but then in the game everything is black apart from the main sprite and after a few click the games crashes
- Star Wars: no collision with other sprite, color palette seems fine, maybe the audio is a little strange

## Current Debugging Session - Paperboy Analysis

**Executed Tests (January 10, 2026):**
1. Added VDP VRAM write logging to track every write to graphics memory
2. Added CPU instruction counter logging every 10K instructions
3. Loaded Paperboy and ran emulation through 180+ frames
4. Analyzed console output and VDP register writes

**Key Findings:**
- **VDP Registers ARE set**: Reg[0]=0x36, Reg[1]=0xE0 (screen enabled), Reg[2-10] initialized
- **NO VRAM writes ever occur**: writeDataPort() callback never logged, meaning VDP.writeDataPort() is never called
- **Frames render all black**: Consistent 0 non-zero pixels across frames 1-180, only color is palette index 0 (black)
- **CPU boot code executes**: First bytes match expected ROM pattern (DI, IM 1, LD SP, etc.)
- **No CPU infinite loops detected**: Frame completion logic works without maxInstructions errors

**Hypothesis:**
Paperboy's boot code executes mapper init and VDP setup correctly, but then enters an infinite loop or stalls before reaching the code section that loads graphics into VRAM. This could be:
1. Z80 HALT instruction waiting for interrupt that never comes properly
2. Conditional branch taking wrong path (flag setting bug?)
3. Z80 opcode not implemented correctly causing execution to skip graphics loading code
4. Memory write to wrong address (mapper registers not set correctly?)

**Next Debug Steps:**
- Enable detailed PC logging (every instruction, not every 10K)
- Compare first 1000 instructions with MEKA's execution trace
- Check if CPU is stuck in HALT or infinite loop at specific PC
- Verify mapper registers (0xFFFC-0xFFFF) are being written correctly
- Trace exactly which Z80 instruction ends graphics loading code startup


- Ultima 4: May be fixed with VDP interrupt fix (was hanging on HALT at boot)
- Wonder Boy III the dragon's trap: Can go past initialization of the rom, only black screen and no sound/visual or input is working.
- Rastan: the trademark and copyright font and garbled as well as the push start button and the intermission, the game however runs fine
- Phantasy Star: can't use the in game save feature, maybe we need to implement something for the battery save?
- Aleste: the main screen seems working but then in the game everything is black apart from the main sprite and after a few click the games crashes
- Star Wars: no collision with other sprite, color palette seems fine, maybe the audio is a little strange

## Things missing
- the equivalent of the master system 1 start button on the console to see for example the menu in wonder boy in monster land

## Critical Z80/VDP Issues Identified

### Z80 CPU Issues Found & Fixed

1. **RLD/RRD Cycle Count Bug** ✅ FIXED
   - Was set to `2` cycles, should be `18` like Meka
   - Found in `cpuRLD()` and `cpuRRD()` functions

2. **IN (F), (C) Missing** ✅ FIXED
   - Added undocumented opcode 0x70 that reads to dummy location
   - Sets flags (Z, S, P) based on input value but doesn't update any register
   - Found in Meka `CodesED.h` line with `case IN_F_xC`

3. **RLD/RRD Flag Preservation** - CHECK REQUIRED
   - Per Meka docs: `R->AF.B.l=PZSTable[R->AF.B.h]|(R->AF.B.l&C_FLAG);`
   - Carry flag must be PRESERVED (our impl currently resets H/N but should preserve C)
   - Current code sets H=0, N=0, P/Z/S calculated - but need to verify C_FLAG preservation

### Z80 CPU Issues Still To Fix

1. **ED Prefix Undocumented Opcodes** 
   - DB_4C, DB_54, DB_5C, DB_64, DB_6C, DB_74, DB_7C need NOP behavior (0x44 NEG group)
   - Also DB_55, DB_5D, DB_65, DB_6D, DB_75, DB_7D for RETN group
   - And DB_77, DB_7F as undocumented NOPs
   - Check CodesED.h lines 115-125 for all cases

2. **Block Transfer/Compare Ops - Flag Handling**
   - LDI/LDIR/LDD/LDDR: Must set P_FLAG if BC-1 != 0 (affects repeat condition)
   - CPI/CPIR/CPD/CPDR: BC decrement logic and flag setting may be incorrect
   - Reference: Look at `cpuLDI()`, `cpuCPIR()` implementations

3. **LD_R_A Implementation** 
   - Per Meka: `R->R7 = R->AF.B.h & 0x80;` - upper bit stored separately
   - Current code at line 2297: `case 0x4F: this.registerR = this.registerAF.hi;`
   - May not handle 7-bit vs full R register correctly

4. **Cycle Counts** - Verify all ED opcodes match Meka:
   - Block ops (LDIR, CPIR, INIR, OTIR) = 21 cycles per iteration in Meka
   - Check implementation in block operation methods

### VDP Issues to Check
1. **Sprite Rendering** - Star Wars lacks collision detection
   - Verify sprite priority and collision flag generation
   - Check SAT (Sprite Attribute Table) parsing
   - Collision detection flag should be set in VDP status register

2. **Screen Enable Flag** - Wonder Boy III shows black screen
   - VDP register 1, bit 6 controls screen enable
   - If screen is disabled, should render black or use backdrop color
   - Verify: `vdp.ts` `_screenDisabled` usage in rendering pipeline

3. **Interrupt Timing** ✅ FIXED
   - ISSUE: VDP.Update() was clearing requestInterrupt every frame at start (line 103)
   - This caused interrupts to be lost before CPU could service them
   - Paperboy would HALT waiting for vblank interrupt but it was never delivered
   - FIX: Removed the clearing logic, now interrupt persists until read via getStatus()
   - Frame interrupt now only generated when entering vblank + register 1 bit 5 set
   - Should fix Paperboy, Strider, Ultima 4 which hang on HALT at boot

### Recommended Debugging Steps by ROM Difficulty

**STEP 0: Setup Debug Infrastructure**
1. Use `emulator.enableBootDebug(true)` before calling `emulator.start()` to log first 50 instructions
2. Add `console.log()` statements to `Emulator.writeMemory()` for addresses >= 0xFFFC to see mapper register writes
3. Add logging to `VDP.setControlWord()` to see when video mode registers are written

**EASIEST - Paperboy, Strider, Ultima 4** (won't start)
1. Enable boot debug logging and check if Z80 PC ever advances past 0x0000-0x0100
2. Look for LDIR/mapper write opcodes in first 50 instructions - these should setup banking
3. Check if ROM mapper initialization code is executing (should write to 0xFFFC-0xFFFF in boot sequence)
4. If CPU hangs, look for infinite HALT or JP instruction pointing back to itself
5. Verify readMemory() returns correct first bytes from 0x0000 - should match `readMemory(0x0000) === 0xF3` (DI)

**MEDIUM - Aleste, Wonder Boy III** (boot but black screen)
1. Log passes 100 instructions - check if VDP registers are being written
2. Search for VDP port writes (0xBE for data, 0xBF for control) using logging in writeIOMemory()
3. Verify VDP register 1 is being set with screen enable bit (bit 6) - if not, screen will be black
4. Check `_screenDisabled` flag in VDP after first frame - if true, rendering outputs black
5. Monitor if VDP interrupt request flag is being set/cleared properly

**HARDEST - Rastan** (garbled graphics), **Star Wars** (no collision)
1. Enable full VDP logging - create sprite buffer dump at frame 10-20 for visual inspection
2. Compare SAT (Sprite Attribute Table) parsing with Meka: `TMP/srcs/vdp.cpp` lines handling sprite rendering
3. Verify collision detection flag in VDP status register (0x9F) - currently may not be setting collision bit
4. Check CRAM (color RAM) writes - palette corruption usually means color index mapping is wrong
5. For Rastan: garbled font suggests tile/map rendering issue, not sprite issue

## Common pitfalls
Here are some typical issues faced when programming the SMS.

### Mapper initialization
The standard Sega mapper must be initialized by code located within the first 1K of ROM. This is because the $0400-$BFFF memory region will point to ROM only if if the mapper chip has a reset input, which not all have. However it is guaranteed that code and data placed in the first 1K of ROM are always accessible, providing a safe area to handle mapper initialization. For example:

        .org    $0000
        di
        im      1
        jp      init

        .org    $0080 ; Or any other location within $0000-$03FF
init:
        ; This maps the first 48K of ROM to $0000-$BFFF
        ld      de, $FFFC
        ld      hl, init_tab
        ld      bc, $0004
        ldir

        jp      main

init_tab: ; Table must exist within first 1K of ROM
        .db     $00, $00, $01, $02



- note: On a Master System, mapper initialization is performed by the BIOS at start-up. However, commercial software does this again, to deal with consoles with no on-board ROM such as the Game Gear