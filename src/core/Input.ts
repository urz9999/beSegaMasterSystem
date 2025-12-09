/**
 * Input handler for Sega Master System controllers
 * Manages keyboard input for two players
 */
export class Input {
  private keyboardPort1: number = 0xFF; // All buttons released (bits set)
  private keyboardPort2: number = 0xFF; // All buttons released (bits set)
  
  // Key mappings for Player 1
  private readonly PLAYER1_KEYS: { [key: string]: number } = {
    'ArrowUp': 0,    // Up
    'ArrowDown': 1,  // Down
    'ArrowLeft': 2,  // Left
    'ArrowRight': 3, // Right
    'z': 4,          // Button 1
    'x': 5,          // Button 2
    'Enter': 6,      // Start/Pause
  };
  
  // Key mappings for Player 2
  private readonly PLAYER2_KEYS: { [key: string]: number } = {
    'w': 0,          // Up
    's': 1,          // Down
    'a': 2,          // Left
    'd': 3,          // Right
    'q': 4,          // Button 1
    'e': 5,          // Button 2
  };
  
  constructor() {
    this.setupKeyboardListeners();
  }
  
  private setupKeyboardListeners(): void {
    window.addEventListener('keydown', (event) => this.handleKeyDown(event));
    window.addEventListener('keyup', (event) => this.handleKeyUp(event));
  }
  
  private handleKeyDown(event: KeyboardEvent): void {
    const key = event.key;
    
    // Check Player 1 keys
    if (key in this.PLAYER1_KEYS) {
      this.setKeyPressed(1, this.PLAYER1_KEYS[key]!);
      event.preventDefault();
    }
    // Check Player 2 keys
    else if (key in this.PLAYER2_KEYS) {
      this.setKeyPressed(2, this.PLAYER2_KEYS[key]!);
      event.preventDefault();
    }
  }
  
  private handleKeyUp(event: KeyboardEvent): void {
    const key = event.key;
    
    // Check Player 1 keys
    if (key in this.PLAYER1_KEYS) {
      this.setKeyReleased(1, this.PLAYER1_KEYS[key]!);
      event.preventDefault();
    }
    // Check Player 2 keys
    else if (key in this.PLAYER2_KEYS) {
      this.setKeyReleased(2, this.PLAYER2_KEYS[key]!);
      event.preventDefault();
    }
  }
  
  public setKeyPressed(player: number, key: number): void {
    const port = player === 1 ? 'keyboardPort1' : 'keyboardPort2';
    this[port] = this.bitReset(this[port], key);
  }
  
  public setKeyReleased(player: number, key: number): void {
    const port = player === 1 ? 'keyboardPort1' : 'keyboardPort2';
    this[port] = this.bitSet(this[port], key);
  }
  
  public getPort1(): number {
    return this.keyboardPort1;
  }
  
  public getPort2(): number {
    return this.keyboardPort2;
  }
  
  private bitSet(value: number, bit: number): number {
    return value | (1 << bit);
  }
  
  private bitReset(value: number, bit: number): number {
    return value & ~(1 << bit);
  }
}