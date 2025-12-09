/**
 * PSG (Programmable Sound Generator) - SN76489
 * Handles audio generation for the Sega Master System
 */

export class PSG {
  // Constants
  private static readonly FREQUENCY = 44100;
  private static readonly BUFFER_SIZE = 1024;
  
  // Audio buffers
  private buffer: Int16Array = new Int16Array(PSG.BUFFER_SIZE);
  private currentBufferPos: number = 0;
  
  // Sound registers
  private tones: Uint16Array = new Uint16Array(4);  // 3 tone + 1 noise
  private volume: Uint8Array = new Uint8Array(4);
  private counters: Int32Array = new Int32Array(4);
  private polarity: Int8Array = new Int8Array(4);
  
  // Volume lookup table (logarithmic attenuation)
  private volumeTable: Int32Array = new Int32Array(16);
  
  // State
  private latchedChannel: number = 0;
  private isToneLatched: boolean = true;
  private cycles: number = 0;
  private LFSR: number = 0x8000;  // Linear Feedback Shift Register for noise
  private bufferUpdateCount: number = 0;
  private updateBufferLimit: number = 0;
  
  // Audio context for Web Audio API
  private audioContext: AudioContext | null = null;
  private lowPassFilter: BiquadFilterNode | null = null;
  private audioBufferQueue: Int16Array[] = [];
  private nextStartTime: number = 0;
  private isMuted: boolean = false;
  
  constructor() {
    this.initVolumeTable();
    this.calculateUpdateBufferLimit();
    this.reset();
  }
  
  private initVolumeTable(): void {
    const maxVolume = 8000;
    const twodBScalingFactor = 0.79432823; // each volume setting gets lower by 2 decibels
    
    let vol = maxVolume;
    for (let i = 0; i < 15; i++) {
      this.volumeTable[i] = Math.floor(vol);
      vol *= twodBScalingFactor;
    }
    
    // Volume 15 is silent
    this.volumeTable[15] = 0;
  }
  
  private calculateUpdateBufferLimit(): void {
    // Calculate how many sound clock cycles before adding element to buffer
    const sdlCallbackFreq = (PSG.FREQUENCY / PSG.BUFFER_SIZE) + 1;
    const clockSpeed = 220000; // 3.3MHz / 16
    
    let updateBufferLimit = clockSpeed / sdlCallbackFreq;
    updateBufferLimit /= PSG.BUFFER_SIZE;
    this.updateBufferLimit = updateBufferLimit;
  }
  
  public reset(): void {
    this.bufferUpdateCount = 0;
    this.buffer.fill(0);
    this.tones.fill(0);
    this.counters.fill(0);
    
    for (let i = 0; i < 4; i++) {
      this.volume[i] = 0xF;
      this.polarity[i] = 1;
    }
    
    this.latchedChannel = 0;
    this.isToneLatched = true;
    this.currentBufferPos = 0;
    this.cycles = 0;
    this.LFSR = 0x8000;
  }
  
  public writeData(_cycles: number, data: number): void {
    // If bit 7 is set, it updates the latch
    if (this.testBit(data, 7)) {
      // Channel is identified by bits 6 and 5
      let channel = (data >> 5) & 0x3;
      this.latchedChannel = channel;
      
      // If bit 4 is set, we're latching volume, otherwise tone
      this.isToneLatched = !this.testBit(data, 4);
      
      // Bottom 4 bits are the data to be updated
      const channelData = data & 0xF;
      
      if (this.isToneLatched) {
        if (this.latchedChannel === 3) {
          // Noise register is only 4 bits
          this.tones[3] = channelData;
          this.LFSR = 0x8000;
        } else {
          let currentValue = this.tones[this.latchedChannel]!;
          // Keep the top bits the same, replace bottom 4
          currentValue = (currentValue & 0xFFF0) | channelData;
          this.tones[this.latchedChannel] = currentValue;
        }
      } else {
        this.volume[this.latchedChannel] = channelData;
      }
    } else {
      // Updating the currently latched register
      if (this.isToneLatched) {
        if (this.latchedChannel === 3) {
          this.tones[3] = data & 0xF;
          this.LFSR = 0x8000;
        } else {
          let currentValue = this.tones[this.latchedChannel]!;
          const currentLowNibble = currentValue & 0xF;
          
          // Update the top 6 bits with the low 6 bits of data
          let channelData = (data & 0x3F) << 4;
          channelData |= currentLowNibble;
          this.tones[this.latchedChannel] = channelData;
        }
      } else {
        this.volume[this.latchedChannel] = data & 0xF;
      }
    }
  }
  
  public Update(cyclesMac: number): void {
    const sampleRate = 16;
    cyclesMac /= sampleRate;
    
    this.cycles += cyclesMac;
    
    const floor = Math.floor(this.cycles);
    this.cycles -= floor;
    this.bufferUpdateCount += floor;
    
    // Generate tone for channels 0, 1, 2
    let tone = 0;
    
    for (let i = 0; i < 3; i++) {
      if (this.tones[i] === 0) {
        continue;
      }
      
      this.counters[i]! -= floor;
      
      if (this.counters[i]! <= 0) {
        this.counters[i] = this.tones[i]!;
        this.polarity[i]! *= -1;
      }
      
      tone += this.volumeTable[this.volume[i]!]! * this.polarity[i]!;
    }
    
    // Generate noise (channel 3)
    if (this.tones[3] !== 0) {
      this.counters[3]! -= floor;
      
      if (this.counters[3]! <= 0) {
        const freq = this.tones[3]! & 0x3;
        
        let count = 0;
        switch (freq) {
          case 0: count = 0x10; break;
          case 1: count = 0x20; break;
          case 2: count = 0x40; break;
          case 3: count = this.tones[2]!; break;
        }
        
        this.counters[3] = count;
        this.polarity[3]! *= -1;
        
        // If polarity changed from -1 to 1, shift the random number
        if (this.polarity[3] === 1) {
          const isWhiteNoise = this.testBit(this.tones[3]!, 2);
          const tappedBits = this.bitGetVal(this.tones[3]!, 0) | 
                            (this.bitGetVal(this.tones[3]!, 3) << 3);
          
          const parity = this.calculateParity(this.LFSR & tappedBits);
          const feedback = isWhiteNoise ? parity : (this.LFSR & 1);
          this.LFSR = (this.LFSR >> 1) | (feedback << 15);
        }
      }
      
      tone += this.volumeTable[this.volume[3]!]! * (this.LFSR & 1);
    }
    
    // Add to buffer if we've accumulated enough cycles
    if (this.bufferUpdateCount >= this.updateBufferLimit) {
      if (this.currentBufferPos < PSG.BUFFER_SIZE) {
        this.buffer[this.currentBufferPos] = tone;
      }
      
      this.currentBufferPos++;
      this.bufferUpdateCount = this.updateBufferLimit - this.bufferUpdateCount;
    }
  }
  
  private calculateParity(data: number): number {
    let bitCount = 0;
    for (let i = 0; i < 4; i++) {
      if (this.testBit(data, i)) {
        bitCount++;
      }
    }
    return (bitCount % 2) === 0 ? 0 : 1;
  }
  
  private testBit(data: number, bit: number): boolean {
    const mask = 1 << bit;
    return (data & mask) !== 0;
  }
  
  private bitGetVal(data: number, bit: number): number {
    const mask = 1 << bit;
    return (data & mask) ? 1 : 0;
  }
  
  public getBuffer(): Int16Array {
    return this.buffer;
  }
  
  public resetBufferPosition(): void {
    this.currentBufferPos = 0;
  }
  
  public initAudio(): void {
    if (!this.audioContext) {
      this.audioContext = new AudioContext({ sampleRate: PSG.FREQUENCY });
      this.nextStartTime = this.audioContext.currentTime;
      
      // Create low-pass filter to soften high frequencies
      this.lowPassFilter = this.audioContext.createBiquadFilter();
      this.lowPassFilter.type = 'lowpass';
      this.lowPassFilter.frequency.value = 8000; // Cut off harsh frequencies above 8kHz
      this.lowPassFilter.Q.value = 0.7; // Gentle rolloff
      this.lowPassFilter.connect(this.audioContext.destination);
      
      // Resume audio context if suspended (required by browser policy)
      if (this.audioContext.state === 'suspended') {
        this.audioContext.resume();
      }
    }
  }
  
  public resumeAudio(): void {
    if (this.audioContext && this.audioContext.state === 'suspended') {
      this.audioContext.resume();
    }
  }
  
  public playBuffer(): void {
    if (!this.audioContext || this.currentBufferPos === 0 || this.isMuted) {
      // Reset buffer even if muted
      if (this.isMuted) {
        this.currentBufferPos = 0;
      }
      return;
    }
    
    // Create audio buffer
    const audioBuffer = this.audioContext.createBuffer(1, this.currentBufferPos, PSG.FREQUENCY);
    const channelData = audioBuffer.getChannelData(0);
    
    // Convert Int16 to Float32 normalized to [-1, 1]
    for (let i = 0; i < this.currentBufferPos; i++) {
      channelData[i] = (this.buffer[i]! / 32768.0);
    }
    
    // Create buffer source
    const source = this.audioContext.createBufferSource();
    source.buffer = audioBuffer;
    
    // Connect through low-pass filter to reduce harsh high frequencies
    if (this.lowPassFilter) {
      source.connect(this.lowPassFilter);
    } else {
      source.connect(this.audioContext.destination);
    }
    
    // Schedule playback - avoid accumulating latency
    const currentTime = this.audioContext.currentTime;
    if (this.nextStartTime < currentTime) {
      // Reset if we've fallen behind
      this.nextStartTime = currentTime;
    }
    
    source.start(this.nextStartTime);
    this.nextStartTime += audioBuffer.duration;
    
    // Prevent too much buffering (max 0.1 seconds ahead)
    const maxLookahead = 0.1;
    if (this.nextStartTime > currentTime + maxLookahead) {
      this.nextStartTime = currentTime + maxLookahead;
    }
    
    // Reset buffer
    this.currentBufferPos = 0;
  }
  
  public setMute(muted: boolean): void {
    this.isMuted = muted;
    if (muted) {
      // Clear any pending audio
      this.currentBufferPos = 0;
    }
  }

  public isMutedState(): boolean {
    return this.isMuted;
  }

  public getState(): any {
    return {
      tones: Array.from(this.tones),
      volume: Array.from(this.volume),
      counters: Array.from(this.counters),
      polarity: Array.from(this.polarity),
      latchedChannel: this.latchedChannel,
      isToneLatched: this.isToneLatched,
      cycles: this.cycles,
      LFSR: this.LFSR,
      bufferUpdateCount: this.bufferUpdateCount,
    };
  }

  public setState(state: any): void {
    this.tones.set(new Uint16Array(state.tones));
    this.volume.set(new Uint8Array(state.volume));
    this.counters.set(new Int32Array(state.counters));
    this.polarity.set(new Int8Array(state.polarity));
    this.latchedChannel = state.latchedChannel;
    this.isToneLatched = state.isToneLatched;
    this.cycles = state.cycles;
    this.LFSR = state.LFSR;
    this.bufferUpdateCount = state.bufferUpdateCount;
  }
}
