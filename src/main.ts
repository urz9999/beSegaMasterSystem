/**
 * Sega Master System Emulator - Main Entry Point
 * Handles UI interaction and emulator lifecycle
 */

import { Emulator } from './core/Emulator';
import { VideoFilters } from './filters/VideoFilters';
import JSZip from 'jszip';

// UI Elements
const canvas = document.getElementById('screen') as HTMLCanvasElement;
let romFile: any = null;

// Use offscreen canvas for 2D rendering
const offscreenCanvas = document.createElement('canvas');
offscreenCanvas.width = 256;
offscreenCanvas.height = 192;
const ctx = offscreenCanvas.getContext('2d', { alpha: false });

const romInput = document.getElementById('rom-input') as HTMLInputElement;
const resetBtn = document.getElementById('reset-btn') as HTMLButtonElement;
const pauseBtn = document.getElementById('pause-btn') as HTMLButtonElement;
const emulatorStatus = document.getElementById('emulator-status') as HTMLSpanElement;
const romName = document.getElementById('rom-name') as HTMLSpanElement;
const fpsDisplay = document.getElementById('fps') as HTMLSpanElement;

// New UI Elements
const overscanToggle = document.getElementById('overscan-toggle') as HTMLInputElement;
const muteToggle = document.getElementById('mute-toggle') as HTMLInputElement;
const filterSelect = document.getElementById('filter-select') as HTMLSelectElement;
const scaleRadios = document.querySelectorAll('input[name="scale"]') as NodeListOf<HTMLInputElement>;
const saveSlots = document.querySelectorAll('.save-slot') as NodeListOf<HTMLDivElement>;

if (!ctx) {
  throw new Error('Failed to get canvas context');
}

// Create emulator instance
const emulator = new Emulator();

// Create video filters instance
const videoFilters = new VideoFilters(canvas);

// State
let frameCount = 0;
let cropOverscan = true;
let currentScale = 3;
let isMuted = false;
let imageData = ctx.createImageData(256, 192);

// Setup frame callback
emulator.setFrameCallback((screen: Uint8Array, width: number, height: number) => {
  frameCount++;
  
  // Log first few frames to verify callback is being called
  if (frameCount <= 5) {
    console.log(`Frame ${frameCount}: width=${width}, height=${height}, screen size=${screen.length}`);
    // Check if screen has any non-zero data
    const nonZero = screen.findIndex(v => v !== 0 && v !== 1);
    console.log(`First non-blank pixel at index: ${nonZero}, value: ${screen[nonZero]}`);
  }
  
  // Apply overscan cropping if enabled
  const displayWidth = cropOverscan ? width - 8 : width;
  const displayHeight = height;
  
  // Recreate ImageData and resize offscreen canvas if dimensions changed
  if (imageData.width !== displayWidth || imageData.height !== displayHeight) {
    imageData = ctx.createImageData(displayWidth, displayHeight);
    offscreenCanvas.width = displayWidth;
    offscreenCanvas.height = displayHeight;
    console.log(`Offscreen canvas resized to ${displayWidth}x${displayHeight}`);
  }
  
  // Convert RGB screen buffer to RGBA ImageData
  // VDP screen buffer is stored as [R, G, B, R, G, B, ...]
  const data = imageData.data;
  const startX = cropOverscan ? 8 : 0; // Skip first 8 pixels if cropping
  
  for (let y = 0; y < displayHeight; y++) {
    for (let x = 0; x < displayWidth; x++) {
      const srcX = x + startX;
      const srcOffset = (y * width + srcX) * 3;  // RGB triplet in source
      const dstOffset = (y * displayWidth + x) * 4;  // RGBA quad in dest
      
      data[dstOffset] = screen[srcOffset] ?? 0;         // R
      data[dstOffset + 1] = screen[srcOffset + 1] ?? 0; // G
      data[dstOffset + 2] = screen[srcOffset + 2] ?? 0; // B
      data[dstOffset + 3] = 255;                        // A (fully opaque)
    }
  }
  
  // Draw to offscreen canvas
  ctx.putImageData(imageData, 0, 0);
  
  // Copy to main canvas (with or without filter)
  videoFilters.render(offscreenCanvas);
  
  // Update FPS display
  fpsDisplay.textContent = emulator.getFPS().toFixed(0);
});

// ROM Loading
romInput.addEventListener('change', async (event) => {
  romFile = (event.target as HTMLInputElement).files?.[0];
  if (!romFile) return;
  emulator.stop();
  emulator.reset();
  await loadRom();
});

// Control Buttons
resetBtn.addEventListener('click', async () => {
  // Stop emulation
  emulator.stop();
  emulator.reset();
  await loadRom();
  
  console.log('Emulator reset');
});

pauseBtn.addEventListener('click', () => {
  emulator.togglePause();
  pauseBtn.textContent = emulator.isPaused ? 'Resume' : 'Pause';
  emulatorStatus.textContent = emulator.isPaused ? 'Paused' : 'Running';
  
  // Resume audio if unpausing
  if (!emulator.isPaused) {
    emulator.getPSG().resumeAudio();
  }
});

// Overscan Toggle
overscanToggle.addEventListener('change', () => {
  cropOverscan = overscanToggle.checked;
  console.log(`Overscan cropping: ${cropOverscan ? 'enabled' : 'disabled'}`);
});

// Mute Toggle
muteToggle.addEventListener('change', () => {
  isMuted = muteToggle.checked;
  emulator.getPSG().setMute(isMuted);
  console.log(`Audio muted: ${isMuted}`);
});

// Screen Scale
scaleRadios.forEach(radio => {
  radio.addEventListener('change', () => {
    if (radio.checked) {
      currentScale = parseInt(radio.value);
      applyScreenScale();
    }
  });
});

function applyScreenScale() {
  const baseWidth = 256;
  const baseHeight = 192;
  canvas.style.width = `${baseWidth * currentScale}px`;
  canvas.style.height = `${baseHeight * currentScale}px`;
  console.log(`Screen scale: ${currentScale}x`);
}

async function loadRom() {
try {
    let romData: Uint8Array | null = null;
    
    // Check if file is a ZIP
    if (romFile.name.toLowerCase().endsWith('.zip')) {
      console.log('Loading ROM from ZIP file...');
      const arrayBuffer = await romFile.arrayBuffer();
      const zip = await JSZip.loadAsync(arrayBuffer);
      
      // Find first ROM file in ZIP
      const romExtensions = ['.sms', '.bin', '.rom'];
      let foundRom = false;
      
      for (const filename of Object.keys(zip.files)) {
        const file = zip.files[filename];
        if (!file || file.dir) continue;
        
        const ext = filename.substring(filename.lastIndexOf('.')).toLowerCase();
        if (romExtensions.includes(ext)) {
          console.log(`Extracting ROM: ${filename}`);
          const romBuffer = await file.async('uint8array');
          romData = romBuffer;
          romName.textContent = filename;
          foundRom = true;
          break;
        }
      }
      
      if (!foundRom) {
        throw new Error('No ROM file found in ZIP (.sms, .bin, .rom)');
      }
    } else {
      // Direct ROM file
      const arrayBuffer = await romFile.arrayBuffer();
      romData = new Uint8Array(arrayBuffer);
      romName.textContent = romFile.name;
    }
    
    if (!romData) {
      throw new Error('Failed to load ROM data');
    }
    
    console.log(`ROM loaded: ${romName.textContent} (${romData.length} bytes)`);
    
    // Load ROM and start emulation
    emulator.loadROM(romData, romFile.name);
    
    // Enable boot debug for Paperboy
    if (romFile.name.includes('Paperboy')) {
      console.log('📍 Paperboy detected - enabling boot trace');
      emulator.enableBootDebug(true);
    }
    
    emulator.start();
    
    // Resume audio context on user interaction (required by browsers)
    emulator.getPSG().resumeAudio();
    
    emulatorStatus.textContent = 'Running';
    
    // Enable controls
    resetBtn.disabled = false;
    pauseBtn.disabled = false;
    
  } catch (error) {
    console.error('Failed to load ROM:', error);
    emulatorStatus.textContent = 'Error loading ROM';
  }
}

// Apply default scale
applyScreenScale();

// Video Filter
filterSelect.addEventListener('change', () => {
  const filter = filterSelect.value as any;
  videoFilters.clearFilters();
  videoFilters.applyFilter(filter);
  console.log(`Video filter: ${filter}`);
});

// Save States - Keyboard shortcuts (F1-F8 to save, 1-8 to load)
document.addEventListener('keydown', (e) => {
  if (!emulator.isRomLoaded || emulator.isPaused) return;
  
  // F1-F8: Save to slot
  if (['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8'].includes(e.key)) {
    e.preventDefault();
    const slotNum = parseInt(e.key.substring(1));
    saveToSlot(slotNum);
    return;
  }
  
  // 1-8: Load from slot
  if (['1', '2', '3', '4', '5', '6', '7', '8'].includes(e.key) && !e.ctrlKey && !e.altKey && !e.shiftKey) {
    const slotNum = parseInt(e.key);
    loadFromSlot(slotNum);
    return;
  }
});

function saveToSlot(slotNum: number) {
  try {
    // Set saving state (orange)
    const slot = document.querySelector(`.save-slot[data-slot="${slotNum}"]`);
    if (slot) slot.classList.add('saving');
    
    const state = emulator.saveState();
    const saveData = {
      state,
      timestamp: Date.now()
    };
    localStorage.setItem(`sms_savestate_${slotNum}`, JSON.stringify(saveData));
    emulatorStatus.textContent = `Saved to slot ${slotNum}`;
    
    // Remove saving state and update
    setTimeout(() => {
      if (slot) slot.classList.remove('saving');
      updateSaveSlots();
    }, 200);
    
    console.log(`State saved to slot ${slotNum}`);
  } catch (error) {
    console.error('Failed to save state:', error);
    emulatorStatus.textContent = 'Save failed';
  }
}

function loadFromSlot(slotNum: number) {
  const saveData = localStorage.getItem(`sms_savestate_${slotNum}`);
  if (!saveData) {
    emulatorStatus.textContent = `Slot ${slotNum} is empty`;
    return;
  }
  
  try {
    const data = JSON.parse(saveData);
    emulator.loadState(data.state);
    emulatorStatus.textContent = `Loaded slot ${slotNum}`;
    console.log(`State loaded from slot ${slotNum}`);
  } catch (error) {
    console.error('Failed to load state:', error);
    emulatorStatus.textContent = 'Load failed';
  }
}

// Update slot indicators on load
function updateSaveSlots() {
  saveSlots.forEach(slot => {
    const slotNum = slot.dataset.slot;
    const saveData = localStorage.getItem(`sms_savestate_${slotNum}`);
    if (saveData) {
      slot.classList.add('active');
      try {
        const data = JSON.parse(saveData);
        const date = new Date(data.timestamp);
        slot.setAttribute('data-tooltip', `${date.toLocaleDateString()} ${date.toLocaleTimeString()}`);
      } catch (e) {
        slot.setAttribute('data-tooltip', 'Save data available');
      }
    } else {
      slot.classList.remove('active');
      slot.removeAttribute('data-tooltip');
    }
  });
}

// Initialize
console.log('🎮 Sega Master System Emulator');
console.log('Load a ROM file to begin');
emulatorStatus.textContent = 'READY';
updateSaveSlots();

// Enable audio on first user interaction (browser requirement)
const enableAudioOnInteraction = () => {
  emulator.getPSG().resumeAudio();
  document.removeEventListener('click', enableAudioOnInteraction);
  document.removeEventListener('keydown', enableAudioOnInteraction);
};
document.addEventListener('click', enableAudioOnInteraction, { once: true });
document.addEventListener('keydown', enableAudioOnInteraction, { once: true });
