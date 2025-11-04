/* tslint:disable */
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {GoogleGenAI, LiveServerMessage, Modality, Session} from '@google/genai';
import {LitElement, css, html} from 'lit';
import {customElement, state} from 'lit/decorators.js';
import {createBlob, decode, decodeAudioData} from './utils';
import './visual-3d';

@customElement('gdm-live-audio')
export class GdmLiveAudio extends LitElement {
  @state() isRecording = false;
  @state() status = '';
  @state() error = '';
  @state() systemInstruction = '';
  @state() voiceName = 'Orus'; // Default voice name

  private client: GoogleGenAI;
  private session: Session;
  // Fix: Replace window.webkitAudioContext with AudioContext
  private inputAudioContext = new (window.AudioContext)({sampleRate: 16000});
  // Fix: Replace window.webkitAudioContext with AudioContext
  private outputAudioContext = new (window.AudioContext)({sampleRate: 24000});
  @state() inputNode = this.inputAudioContext.createGain();
  @state() outputNode = this.outputAudioContext.createGain();
  private nextStartTime = 0;
  private mediaStream: MediaStream;
  private sourceNode: AudioBufferSourceNode;
  private scriptProcessorNode: ScriptProcessorNode;
  private sources = new Set<AudioBufferSourceNode>();

  static styles = css`
    :host {
      display: block;
      color: white;
    }

    #status {
      position: absolute;
      bottom: 25vh; /* Adjusted to be higher, above the new controls */
      left: 0;
      right: 0;
      z-index: 10;
      text-align: center;
      color: white; /* Make status text visible */
      font-size: 1.1em;
    }

    .controls {
      z-index: 10;
      position: absolute;
      bottom: 10vh; /* Keep consistent bottom positioning */
      left: 0;
      right: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-direction: column;
      gap: 10px; /* Keep consistent gap */
    }

    .input-group {
      display: flex;
      flex-direction: column;
      gap: 5px;
      width: 300px; /* Fixed width for consistency */
      margin-bottom: 10px;
    }

    .input-group label {
      color: white;
      font-size: 0.9em;
      margin-left: 5px;
      text-align: left;
    }

    .input-group textarea {
      background: rgba(255, 255, 255, 0.1);
      border: 1px solid rgba(255, 255, 255, 0.2);
      border-radius: 8px;
      color: white;
      padding: 8px 12px;
      font-family: inherit; /* Inherit font for consistency */
      font-size: 1em;
      min-height: 40px;
      resize: vertical; /* Allow vertical resizing for textareas */
      outline: none;
    }

    .input-group textarea:focus {
      border-color: rgba(255, 255, 255, 0.5);
    }

    .controls button {
      outline: none;
      border: 1px solid rgba(255, 255, 255, 0.2);
      color: white;
      border-radius: 12px;
      background: rgba(255, 255, 255, 0.1);
      width: 64px;
      height: 64px;
      cursor: pointer;
      font-size: 24px;
      padding: 0;
      margin: 0;
      display: flex;
      align-items: center;
      justify-content: center;

      &:hover {
        background: rgba(255, 255, 255, 0.2);
      }
    }

    .controls button[disabled] {
      opacity: 0.5;
      cursor: not-allowed;
    }

    .controls button#applyButton {
      width: auto; /* Allow button to size to content */
      padding: 10px 20px;
      font-size: 1em;
      background: rgba(0, 123, 255, 0.2); /* A slightly different color for distinction */
      border-color: rgba(0, 123, 255, 0.4);
      margin-top: 10px; /* Space between inputs and buttons */
      min-width: 150px;
      height: auto;
    }
    .controls button#applyButton:hover {
      background: rgba(0, 123, 255, 0.4);
    }

    .controls button#startButton svg circle {
      fill: #c80000; /* Red color for record button */
    }

    .controls button#stopButton svg rect {
      fill: #000000; /* Black color for stop button */
    }
  `;

  constructor() {
    super();
    this.outputNode.connect(this.outputAudioContext.destination);
    this.initAudio();
    this.initSession(); // Initialize session after states are set
  }

  private initAudio() {
    this.nextStartTime = this.outputAudioContext.currentTime;
  }

  // GoogleGenAI client is now initialized within initSession to ensure latest API key is used
  // private async initClient() { ... } // This method is no longer needed

  private async initSession() {
    // Create GoogleGenAI client here as per guidelines
    this.client = new GoogleGenAI({apiKey: process.env.API_KEY});

    const model = 'gemini-2.5-flash-native-audio-preview-09-2025';

    try {
      // Close existing session if it exists to clean up resources
      if (this.session) {
        this.session.close();
      }

      this.session = await this.client.live.connect({
        model: model,
        callbacks: {
          onopen: () => {
            this.updateStatus('Session Opened');
            this.error = ''; // Clear any previous errors on successful open
          },
          onmessage: async (message: LiveServerMessage) => {
            const audio =
              message.serverContent?.modelTurn?.parts[0]?.inlineData;

            if (audio) {
              this.nextStartTime = Math.max(
                this.nextStartTime,
                this.outputAudioContext.currentTime,
              );

              const audioBuffer = await decodeAudioData(
                decode(audio.data),
                this.outputAudioContext,
                24000,
                1,
              );
              const source = this.outputAudioContext.createBufferSource();
              source.buffer = audioBuffer;
              source.connect(this.outputNode);
              source.addEventListener('ended', () => {
                this.sources.delete(source);
              });

              source.start(this.nextStartTime);
              this.nextStartTime = this.nextStartTime + audioBuffer.duration;
              this.sources.add(source);
            }

            const interrupted = message.serverContent?.interrupted;
            if (interrupted) {
              for (const source of this.sources.values()) {
                source.stop();
                this.sources.delete(source);
              }
              this.nextStartTime = 0;
            }
          },
          onerror: (e: ErrorEvent) => {
            this.updateError(`Error: ${e.message}`);
            this.updateStatus('Session Error');
          },
          onclose: (e: CloseEvent) => {
            this.updateStatus(`Session Closed: ${e.reason || 'Connection lost'}`);
            // Attempt to re-initialize session if it was an unexpected close, or user changes settings
            if (!this.isRecording) { // Only re-init if not actively recording
               // this.initSession(); // Re-initializing here might cause infinite loop on errors, better to rely on user action or specific error handling
            }
          },
        },
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {prebuiltVoiceConfig: {voiceName: this.voiceName}},
            // languageCode: 'en-GB'
          },
          systemInstruction: this.systemInstruction || undefined, // Only include if not empty
        },
      });
      this.updateStatus('Session Initialized. Ready to record.');
    } catch (e) {
      console.error(e);
      this.updateError(`Failed to initialize session: ${e.message}`);
      this.updateStatus('Initialization Failed');
    }
  }

  private updateStatus(msg: string) {
    this.status = msg;
  }

  private updateError(msg: string) {
    this.error = msg;
  }

  private handleSystemInstructionInput(event: Event) {
    this.systemInstruction = (event.target as HTMLTextAreaElement).value;
  }

  private handleVoiceNameInput(event: Event) {
    this.voiceName = (event.target as HTMLTextAreaElement).value;
  }

  private async startRecording() {
    if (this.isRecording) {
      return;
    }

    this.inputAudioContext.resume();

    this.updateStatus('Requesting microphone access...');

    try {
      this.mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: false,
      });

      this.updateStatus('Microphone access granted. Starting capture...');

      this.sourceNode = this.inputAudioContext.createMediaStreamSource(
        this.mediaStream,
      );
      this.sourceNode.connect(this.inputNode);

      const bufferSize = 256;
      this.scriptProcessorNode = this.inputAudioContext.createScriptProcessor(
        bufferSize,
        1,
        1,
      );

      this.scriptProcessorNode.onaudioprocess = (audioProcessingEvent) => {
        if (!this.isRecording) return;

        this.session.sendRealtimeInput({media: createBlob(audioProcessingEvent.inputBuffer.getChannelData(0))});
      };

      this.sourceNode.connect(this.scriptProcessorNode);
      this.scriptProcessorNode.connect(this.inputAudioContext.destination);

      this.isRecording = true;
      this.updateStatus('🔴 Recording... Capturing PCM chunks.');
    } catch (err) {
      console.error('Error starting recording:', err);
      this.updateStatus(`Error: ${err.message}`);
      this.stopRecording(); // Ensure cleanup on error
    }
  }

  private stopRecording() {
    if (!this.isRecording && !this.mediaStream && !this.inputAudioContext)
      return;

    this.updateStatus('Stopping recording...');

    this.isRecording = false;

    if (this.scriptProcessorNode && this.sourceNode && this.inputAudioContext) {
      this.scriptProcessorNode.disconnect();
      this.sourceNode.disconnect();
    }

    this.scriptProcessorNode = null;
    this.sourceNode = null;

    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((track) => track.stop());
      this.mediaStream = null;
    }

    this.updateStatus('Recording stopped. Click Start to begin again, or Apply Changes to restart session.');
  }

  private reset() {
    this.stopRecording(); // Ensure recording is stopped before resetting session
    this.initSession(); // This will close the old session and create a new one with current settings
  }

  render() {
    return html`
      <div>
        <div class="controls">
          <div class="input-group">
            <label for="systemInstruction">System Instruction:</label>
            <textarea
              id="systemInstruction"
              .value=${this.systemInstruction}
              @input=${this.handleSystemInstructionInput}
              rows="3"
              placeholder="e.g., You are a friendly customer support agent."></textarea>
          </div>
          <div class="input-group">
            <label for="voiceName">Voice Name:</label>
            <textarea
              id="voiceName"
              .value=${this.voiceName}
              @input=${this.handleVoiceNameInput}
              rows="1"
              placeholder="e.g., Orus, Zephyr, Puck, Charon, Kore, Fenrir"></textarea>
          </div>
          <button
            id="applyButton"
            @click=${this.reset}
            ?disabled=${this.isRecording}>
            Apply Changes
          </button>
          <button
            id="resetButton"
            @click=${this.reset}
            ?disabled=${this.isRecording}>
            <svg
              xmlns="http://www.w3.org/2000/svg"
              height="40px"
              viewBox="0 -960 960 960"
              width="40px"
              fill="#ffffff">
              <path
                d="M480-160q-134 0-227-93t-93-227q0-134 93-227t227-93q69 0 132 28.5T720-690v-110h80v280H520v-80h168q-32-56-87.5-88T480-720q-100 0-170 70t-70 170q0 100 70 170t170 70q77 0 139-44t87-116h84q-28 106-114 173t-196 67Z" />
            </svg>
          </button>
          <button
            id="startButton"
            @click=${this.startRecording}
            ?disabled=${this.isRecording}>
            <svg
              viewBox="0 0 100 100"
              width="32px"
              height="32px"
              fill="#c80000"
              xmlns="http://www.w3.org/2000/svg">
              <circle cx="50" cy="50" r="50" />
            </svg>
          </button>
          <button
            id="stopButton"
            @click=${this.stopRecording}
            ?disabled=${!this.isRecording}>
            <svg
              viewBox="0 0 100 100"
              width="32px"
              height="32px"
              fill="#000000"
              xmlns="http://www.w3.org/2000/svg">
              <rect x="0" y="0" width="100" height="100" rx="15" />
            </svg>
          </button>
        </div>

        <div id="status"> ${this.error ? html`<span style="color: red;">${this.error}</span>` : this.status} </div>
        <gdm-live-audio-visuals-3d
          .inputNode=${this.inputNode}
          .outputNode=${this.outputNode}></gdm-live-audio-visuals-3d>
      </div>
    `;
  }
}