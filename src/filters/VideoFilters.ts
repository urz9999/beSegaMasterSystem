/**
 * Video Filters for Sega Master System Emulator
 * Provides various post-processing effects using WebGL shaders
 * Based on libretro common-shaders
 */

export type FilterType = 'none' | 'antialiasing' | 'crt' | 'super-eagle';

export class VideoFilters {
  private canvas: HTMLCanvasElement;
  private gl: WebGLRenderingContext | null = null;
  private currentFilter: FilterType = 'none';
  
  private program: WebGLProgram | null = null;
  private vertexBuffer: WebGLBuffer | null = null;
  private sourceTexture: WebGLTexture | null = null;
  
  // Temporary canvas for source data
  private tempCanvas: HTMLCanvasElement;
  private tempCtx: CanvasRenderingContext2D;
  
  // Shader uniforms
  private textureLocation: WebGLUniformLocation | null = null;
  private textureSizeLocation: WebGLUniformLocation | null = null;
  private outputSizeLocation: WebGLUniformLocation | null = null;
  
  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    
    // Create temporary canvas to store original pixels
    this.tempCanvas = document.createElement('canvas');
    this.tempCanvas.width = canvas.width;
    this.tempCanvas.height = canvas.height;
    const ctx = this.tempCanvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Failed to get temp canvas context');
    this.tempCtx = ctx;
    
    // Initialize WebGL on main canvas
    this.initWebGL();
    
    // Apply default filter
    this.applyFilter('none');
  }
  
  private initWebGL(): void {
    this.gl = this.canvas.getContext('webgl', { 
      alpha: false,
      antialias: false,
      preserveDrawingBuffer: true
    });
    
    if (!this.gl) {
      console.error('WebGL not supported');
      return;
    }
    
    // Create vertex buffer for a full-screen quad
    // Format: [x, y, u, v] where (x,y) is clip space, (u,v) is texture coords
    const vertices = new Float32Array([
      -1, -1,  0, 1,
       1, -1,  1, 1,
      -1,  1,  0, 0,
       1,  1,  1, 0
    ]);
    
    this.vertexBuffer = this.gl.createBuffer();
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.vertexBuffer);
    this.gl.bufferData(this.gl.ARRAY_BUFFER, vertices, this.gl.STATIC_DRAW);
    
    // Create texture
    this.sourceTexture = this.gl.createTexture();
  }
  
  private getVertexShader(): string {
    return `
      attribute vec2 a_position;
      attribute vec2 a_texCoord;
      varying vec2 v_texCoord;
      
      void main() {
        gl_Position = vec4(a_position, 0.0, 1.0);
        v_texCoord = a_texCoord;
      }
    `;
  }
  
  private getFragmentShader(filter: FilterType): string {
    switch (filter) {
      case 'antialiasing':
        return this.getAntialiasingShader();
      case 'crt':
        return this.getCRTShader();
      case 'super-eagle':
        return this.getSuperEagleShader();
      default:
        return this.getPassthroughShader();
    }
  }
  
  private getPassthroughShader(): string {
    return `
      precision mediump float;
      uniform sampler2D u_texture;
      varying vec2 v_texCoord;
      
      void main() {
        gl_FragColor = texture2D(u_texture, v_texCoord);
      }
    `;
  }
  
  private getAntialiasingShader(): string {
    // Advanced AA based on libretro advanced-aa
    return `
      precision mediump float;
      uniform sampler2D u_texture;
      uniform vec2 u_textureSize;
      uniform vec2 u_outputSize;
      varying vec2 v_texCoord;
      
      void main() {
        vec2 pixel = 1.0 / u_textureSize;
        
        // Sample center and neighbors
        vec4 c = texture2D(u_texture, v_texCoord);
        vec4 l = texture2D(u_texture, v_texCoord + vec2(-pixel.x, 0.0));
        vec4 r = texture2D(u_texture, v_texCoord + vec2(pixel.x, 0.0));
        vec4 u = texture2D(u_texture, v_texCoord + vec2(0.0, -pixel.y));
        vec4 d = texture2D(u_texture, v_texCoord + vec2(0.0, pixel.y));
        
        // Diagonal samples
        vec4 ul = texture2D(u_texture, v_texCoord + vec2(-pixel.x, -pixel.y));
        vec4 ur = texture2D(u_texture, v_texCoord + vec2(pixel.x, -pixel.y));
        vec4 dl = texture2D(u_texture, v_texCoord + vec2(-pixel.x, pixel.y));
        vec4 dr = texture2D(u_texture, v_texCoord + vec2(pixel.x, pixel.y));
        
        // Edge detection
        vec4 edge = abs(l - r) + abs(u - d) + 
                    abs(ul - dr) * 0.5 + abs(ur - dl) * 0.5;
        float edgeStrength = (edge.r + edge.g + edge.b) / 3.0;
        
        // Adaptive blending
        if (edgeStrength > 0.1) {
          vec4 blurred = (c * 4.0 + l + r + u + d + ul + ur + dl + dr) / 12.0;
          gl_FragColor = mix(c, blurred, clamp(edgeStrength * 2.0, 0.0, 0.6));
        } else {
          gl_FragColor = c;
        }
      }
    `;
  }
  
  private getCRTShader(): string {
    // CRT effect based on libretro crt shader
    return `
      precision mediump float;
      uniform sampler2D u_texture;
      uniform vec2 u_textureSize;
      uniform vec2 u_outputSize;
      varying vec2 v_texCoord;
      
      void main() {
        vec2 uv = v_texCoord;
        
        // Barrel distortion
        vec2 cc = uv - 0.5;
        float dist = dot(cc, cc) * 0.2;
        uv = uv + cc * (1.0 + dist) * dist;
        
        // Scanlines
        float scanline = sin(uv.y * u_textureSize.y * 3.14159);
        scanline = scanline * 0.5 + 0.5;
        scanline = pow(scanline, 1.5);
        
        // Sample texture
        vec4 color = texture2D(u_texture, uv);
        
        // Apply scanlines
        color.rgb *= mix(0.7, 1.0, scanline);
        
        // Vignette
        float vignette = 1.0 - dot(cc, cc) * 0.5;
        vignette = pow(vignette, 0.8);
        color.rgb *= vignette;
        
        // Phosphor glow
        color.rgb = pow(color.rgb, vec3(0.9));
        color.rgb = color.rgb * 1.15;
        
        // RGB shift
        vec2 offset = vec2(1.0 / u_textureSize.x, 0.0);
        float r = texture2D(u_texture, uv - offset * 0.5).r;
        float b = texture2D(u_texture, uv + offset * 0.5).b;
        color.r = mix(color.r, r, 0.3);
        color.b = mix(color.b, b, 0.3);
        
        gl_FragColor = vec4(color.rgb, 1.0);
      }
    `;
  }
  
  private getSuperEagleShader(): string {
    // Super Eagle 2x upscaling based on libretro super-eagle
    return `
      precision mediump float;
      uniform sampler2D u_texture;
      uniform vec2 u_textureSize;
      varying vec2 v_texCoord;
      
      bool eq(vec4 a, vec4 b) {
        return length(a - b) < 0.1;
      }
      
      void main() {
        vec2 pixel = 1.0 / u_textureSize;
        vec2 texel = v_texCoord * u_textureSize;
        vec2 fp = fract(texel);
        
        // Get neighbor pixels
        vec4 c = texture2D(u_texture, v_texCoord);
        vec4 t = texture2D(u_texture, v_texCoord + vec2(0.0, -pixel.y));
        vec4 b = texture2D(u_texture, v_texCoord + vec2(0.0, pixel.y));
        vec4 l = texture2D(u_texture, v_texCoord + vec2(-pixel.x, 0.0));
        vec4 r = texture2D(u_texture, v_texCoord + vec2(pixel.x, 0.0));
        vec4 tl = texture2D(u_texture, v_texCoord + vec2(-pixel.x, -pixel.y));
        vec4 tr = texture2D(u_texture, v_texCoord + vec2(pixel.x, -pixel.y));
        vec4 bl = texture2D(u_texture, v_texCoord + vec2(-pixel.x, pixel.y));
        vec4 br = texture2D(u_texture, v_texCoord + vec2(pixel.x, pixel.y));
        
        vec4 result = c;
        
        // Super Eagle algorithm
        if (fp.x < 0.5 && fp.y < 0.5) {
          if (eq(t, l) && !eq(t, r) && !eq(l, b)) {
            result = mix(c, t, 0.5);
          }
        } else if (fp.x >= 0.5 && fp.y < 0.5) {
          if (eq(t, r) && !eq(t, l) && !eq(r, b)) {
            result = mix(c, t, 0.5);
          }
        } else if (fp.x < 0.5 && fp.y >= 0.5) {
          if (eq(b, l) && !eq(b, r) && !eq(l, t)) {
            result = mix(c, b, 0.5);
          }
        } else {
          if (eq(b, r) && !eq(b, l) && !eq(r, t)) {
            result = mix(c, b, 0.5);
          }
        }
        
        // Additional smoothing
        result = mix(result, (c + t + b + l + r) / 5.0, 0.15);
        
        gl_FragColor = result;
      }
    `;
  }
  
  private getHQ4xShader(): string {
    // HQ4x inspired shader (simplified for WebGL)
    return `
      precision mediump float;
      uniform sampler2D u_texture;
      uniform vec2 u_textureSize;
      varying vec2 v_texCoord;
      
      float luma(vec4 color) {
        return dot(color.rgb, vec3(0.299, 0.587, 0.114));
      }
      
      bool similar(vec4 a, vec4 b, float threshold) {
        return abs(luma(a) - luma(b)) < threshold;
      }
      
      void main() {
        vec2 pixel = 1.0 / u_textureSize;
        vec2 texel = v_texCoord * u_textureSize;
        vec2 fp = fract(texel);
        
        // 3x3 kernel
        vec4 c = texture2D(u_texture, v_texCoord);
        vec4 n = texture2D(u_texture, v_texCoord + vec2(0.0, -pixel.y));
        vec4 s = texture2D(u_texture, v_texCoord + vec2(0.0, pixel.y));
        vec4 w = texture2D(u_texture, v_texCoord + vec2(-pixel.x, 0.0));
        vec4 e = texture2D(u_texture, v_texCoord + vec2(pixel.x, 0.0));
        vec4 nw = texture2D(u_texture, v_texCoord + vec2(-pixel.x, -pixel.y));
        vec4 ne = texture2D(u_texture, v_texCoord + vec2(pixel.x, -pixel.y));
        vec4 sw = texture2D(u_texture, v_texCoord + vec2(-pixel.x, pixel.y));
        vec4 se = texture2D(u_texture, v_texCoord + vec2(pixel.x, pixel.y));
        
        float threshold = 0.15;
        vec4 result = c;
        
        // HQ4x-style edge detection and interpolation
        bool nwSim = similar(c, nw, threshold);
        bool neSim = similar(c, ne, threshold);
        bool swSim = similar(c, sw, threshold);
        bool seSim = similar(c, se, threshold);
        
        // Determine which quadrant we're in
        if (fp.x < 0.5 && fp.y < 0.5) {
          // Top-left quadrant
          if (nwSim && similar(n, w, threshold)) {
            result = mix(c, nw, 0.4);
          } else if (similar(n, w, threshold)) {
            result = mix(c, (n + w) / 2.0, 0.3);
          }
        } else if (fp.x >= 0.5 && fp.y < 0.5) {
          // Top-right quadrant
          if (neSim && similar(n, e, threshold)) {
            result = mix(c, ne, 0.4);
          } else if (similar(n, e, threshold)) {
            result = mix(c, (n + e) / 2.0, 0.3);
          }
        } else if (fp.x < 0.5 && fp.y >= 0.5) {
          // Bottom-left quadrant
          if (swSim && similar(s, w, threshold)) {
            result = mix(c, sw, 0.4);
          } else if (similar(s, w, threshold)) {
            result = mix(c, (s + w) / 2.0, 0.3);
          }
        } else {
          // Bottom-right quadrant
          if (seSim && similar(s, e, threshold)) {
            result = mix(c, se, 0.4);
          } else if (similar(s, e, threshold)) {
            result = mix(c, (s + e) / 2.0, 0.3);
          }
        }
        
        // Additional smoothing for better quality
        vec4 avg = (n + s + w + e + nw + ne + sw + se + c * 4.0) / 12.0;
        result = mix(result, avg, 0.1);
        
        gl_FragColor = result;
      }
    `;
  }
  
  private compileShader(type: number, source: string): WebGLShader | null {
    if (!this.gl) return null;
    
    const shader = this.gl.createShader(type);
    if (!shader) return null;
    
    this.gl.shaderSource(shader, source);
    this.gl.compileShader(shader);
    
    if (!this.gl.getShaderParameter(shader, this.gl.COMPILE_STATUS)) {
      console.error('Shader compilation error:', this.gl.getShaderInfoLog(shader));
      this.gl.deleteShader(shader);
      return null;
    }
    
    return shader;
  }
  
  private createProgram(filter: FilterType): WebGLProgram | null {
    if (!this.gl) return null;
    
    const vertexShader = this.compileShader(this.gl.VERTEX_SHADER, this.getVertexShader());
    const fragmentShader = this.compileShader(this.gl.FRAGMENT_SHADER, this.getFragmentShader(filter));
    
    if (!vertexShader || !fragmentShader) return null;
    
    const program = this.gl.createProgram();
    if (!program) return null;
    
    this.gl.attachShader(program, vertexShader);
    this.gl.attachShader(program, fragmentShader);
    this.gl.linkProgram(program);
    
    if (!this.gl.getProgramParameter(program, this.gl.LINK_STATUS)) {
      console.error('Program linking error:', this.gl.getProgramInfoLog(program));
      return null;
    }
    
    return program;
  }
  
  public applyFilter(filter: FilterType): void {
    this.currentFilter = filter;
    
    // Always create shader program (passthrough for 'none')
    this.program = this.createProgram(filter);
    if (!this.program || !this.gl) return;
    
    this.gl.useProgram(this.program);
    
    // Get attribute and uniform locations
    const positionLocation = this.gl.getAttribLocation(this.program, 'a_position');
    const texCoordLocation = this.gl.getAttribLocation(this.program, 'a_texCoord');
    this.textureLocation = this.gl.getUniformLocation(this.program, 'u_texture');
    this.textureSizeLocation = this.gl.getUniformLocation(this.program, 'u_textureSize');
    this.outputSizeLocation = this.gl.getUniformLocation(this.program, 'u_outputSize');
    
    // Setup vertex attributes
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.vertexBuffer);
    this.gl.enableVertexAttribArray(positionLocation);
    this.gl.vertexAttribPointer(positionLocation, 2, this.gl.FLOAT, false, 16, 0);
    this.gl.enableVertexAttribArray(texCoordLocation);
    this.gl.vertexAttribPointer(texCoordLocation, 2, this.gl.FLOAT, false, 16, 8);
    
    console.log(`Filter '${filter}' applied successfully`);
  }
  
  public render(sourceCanvas: HTMLCanvasElement): void {
    if (!this.gl || !this.program) return;
    
    // Debug: log dimensions once to check for mismatch
    if (Math.random() < 0.01) { // Log occasionally to avoid spam
      console.log(`Canvas: ${this.canvas.width}x${this.canvas.height}, Source: ${sourceCanvas.width}x${sourceCanvas.height}`);
    }
    
    // Upload source canvas as texture
    this.gl.bindTexture(this.gl.TEXTURE_2D, this.sourceTexture);
    this.gl.texImage2D(
      this.gl.TEXTURE_2D, 0, this.gl.RGBA, this.gl.RGBA, 
      this.gl.UNSIGNED_BYTE, sourceCanvas
    );
    this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_WRAP_S, this.gl.CLAMP_TO_EDGE);
    this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_WRAP_T, this.gl.CLAMP_TO_EDGE);
    this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_MIN_FILTER, this.gl.NEAREST);
    this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_MAG_FILTER, this.gl.NEAREST);
    
    // Set uniforms
    this.gl.uniform1i(this.textureLocation, 0);
    this.gl.uniform2f(this.textureSizeLocation, sourceCanvas.width, sourceCanvas.height);
    this.gl.uniform2f(this.outputSizeLocation, this.canvas.width, this.canvas.height);
    
    // Clear and render
    this.gl.clearColor(0, 0, 0, 1);
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);
    this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    this.gl.drawArrays(this.gl.TRIANGLE_STRIP, 0, 4);
  }
  
  public clearFilters(): void {
    this.currentFilter = 'none';
  }
  
  public getCurrentFilter(): FilterType {
    return this.currentFilter;
  }
  
  public updateCanvasSize(width: number, height: number): void {
    this.tempCanvas.width = width;
    this.tempCanvas.height = height;
  }
}
