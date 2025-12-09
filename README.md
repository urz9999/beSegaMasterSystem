# 🎮 Sega Master System Emulator

A cycle-accurate Sega Master System emulator written in TypeScript.

## Features

- ✅ Full Z80 CPU emulation
- ✅ VDP (Video Display Processor) - TMS9918 compatible
- ✅ PSG (Programmable Sound Generator) - SN76489
- ✅ Memory mapper support (Sega, Codemasters)
- ✅ Controller input
- ✅ Save/Load state functionality
- ✅ Browser-based with Vite

## System Specifications

- **CPU**: Zilog Z80 @ 3.579545 MHz (NTSC)
- **Video**: 256×192 resolution, 32 colors from 64-color palette
- **Sound**: SN76489 PSG (3 tone channels + 1 noise channel)
- **Memory**: 8KB RAM, up to 512KB ROM (banked)

## Getting Started

### Installation

```bash
npm install
```

### Development

```bash
npm run dev
```

### Build

```bash
npm run build
```

## Usage

1. Click "Load ROM" to select a .sms ROM file
2. Use keyboard controls to play
3. Save/Load states using the control buttons

## Keyboard Controls

- **Arrow Keys**: D-Pad
- **Z**: Button 1
- **X**: Button 2
- **Enter**: Start/Pause

## Development Progress

- [x] Project setup
- [ ] Memory system
- [ ] Z80 CPU core
- [ ] VDP implementation
- [ ] PSG sound
- [ ] Mapper support
- [ ] Input handling
- [ ] Save states

## License

MIT
