import { Component, ChangeDetectionStrategy, inject, signal, effect, viewChild, ElementRef, AfterViewInit, HostListener, computed, OnDestroy } from '@angular/core';
import { LlmService } from '../../services/llm.service';
import { ModelPickerComponent } from '../model-picker/model-picker.component';
import { ToolsMenuComponent } from '../tools-menu/tools-menu.component';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { registerWebMCPTools, type WebMCPToolDescriptor } from '../../services/webmcp-hook';

@Component({
  selector: 'app-chat',
  standalone: true,
  templateUrl: './chat.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ModelPickerComponent, ToolsMenuComponent, CommonModule, FormsModule]
})
export class ChatComponent implements AfterViewInit, OnDestroy {
  llmService = inject(LlmService);
  userInput = signal('');
  messages = this.llmService.messages;
  isLoading = this.llmService.isLoading;
  streamStatus = this.llmService.streamStatus;
  apiError = this.llmService.apiError;
  selectedFile = signal<{name: string, content: string, type: 'text' | 'image'} | null>(null);
  
  // RAG upload state
  ragUploadStatus = this.llmService.ragUploadStatus;
  ragDocuments = this.llmService.ragDocuments;
  isRAGEnabled = computed(() => this.llmService.isRAGSearchEnabled());
  ragIndexingStatus = signal<string | null>(null);
  
  // Fullscreen image viewer state
  fullscreenImage = signal<{ url: string; prompt?: string; model?: string; tokens?: number } | null>(null);

  // TTS (Text-to-Speech) state
  isTTSLoading = this.llmService.isTTSLoading;
  ttsError = this.llmService.ttsError;
  ttsLoadingIndex = signal<number | null>(null);

  // Regex to match indexed file references
  private readonly indexedFilePattern = /\[Attached and indexed: (.+?)\]/g;

  // Track collapsed state for tool results (key: messageIndex-toolIndex)
  collapsedTools = signal<Set<string>>(new Set());
  private webmcpCleanup: (() => void) | null = null;

  chatContainer = viewChild.required<ElementRef<HTMLDivElement>>('chatContainer');
  textArea = viewChild.required<ElementRef<HTMLTextAreaElement>>('userInputArea');
  
  @HostListener('document:keydown.escape')
  onEscapeKey() {
    this.closeFullscreenImage();
  }

  constructor() {
    const tools: WebMCPToolDescriptor[] = [
      {
        name: "chat_get_state",
        description: "Get current chat UI state.",
        handler: () => ({
          messageCount: this.messages().length,
          isLoading: this.isLoading(),
          streamStatus: this.streamStatus(),
          selectedModelId: this.llmService.selectedModel().id,
          selectedTools: this.llmService.selectedTools(),
          hasPendingInput: this.userInput().trim().length > 0,
          hasSelectedFile: !!this.selectedFile(),
        }),
      },
      {
        name: "chat_set_input",
        description: "Set the chat input text without sending.",
        inputSchema: {
          type: "object",
          properties: { text: { type: "string" } },
          required: ["text"],
        },
        handler: (args) => {
          this.userInput.set(String(args?.["text"] || ""));
          this.adjustTextareaHeight();
          return { success: true, length: this.userInput().length };
        },
      },
      {
        name: "chat_send_message",
        description: "Send a chat message via the current model.",
        inputSchema: {
          type: "object",
          properties: { text: { type: "string" } },
        },
        handler: async (args) => {
          const text = String(args?.["text"] || "").trim();
          if (text) this.userInput.set(text);
          await this.sendMessage();
          return { success: true, messageCount: this.messages().length };
        },
      },
      {
        name: "chat_clear_input",
        description: "Clear chat input and selected file.",
        handler: () => {
          this.userInput.set("");
          this.selectedFile.set(null);
          this.adjustTextareaHeight();
          return { success: true };
        },
      },
    ];

    this.webmcpCleanup = registerWebMCPTools(tools);

    effect(() => {
      // when messages change, scroll to bottom
      if (this.messages() && this.chatContainer()) {
        this.scrollToBottom();
      }
    });
  }

  ngAfterViewInit(): void {
    this.adjustTextareaHeight();
  }

  ngOnDestroy(): void {
    this.webmcpCleanup?.();
    this.webmcpCleanup = null;
  }
  // Video generation state from service
  isVideoGenerating = this.llmService.isVideoGenerating;
  videoProgress = this.llmService.videoProgress;
  videoError = this.llmService.videoError;
  
  async sendMessage(): Promise<void> {
    if (this.isLoading() || this.isVideoGenerating() || (this.userInput().trim() === '' && !this.selectedFile())) return;
    
    let message = this.userInput();
    const file = this.selectedFile();
    const attachments: string[] = [];
    
    // Check if current model is a video generation model
    const currentModel = this.llmService.selectedModel();
    if (currentModel && this.llmService.isVideoModel(currentModel)) {
      await this.handleVideoGeneration(message);
      return;
    }
    
    if (file) {
      if (file.type === 'text') {
        // Check if RAG Search is enabled - auto-upload text files to knowledge base
        if (this.isRAGEnabled()) {
          // Wait for RAG upload to complete BEFORE sending message
          // This ensures the document is indexed and threadId is set
          await this.uploadFileToRAG(file.name, file.content);
          // Still include a reference in the message
          message += `\n\n[Attached and indexed: ${file.name}]`;
        } else {
          // No RAG - include content inline as before
          message += `\n\n[Attached File: ${file.name}]\n${file.content}`;
        }
      } else {
        attachments.push(file.content);
      }
    }

    this.llmService.sendMessage(message, attachments);
    this.userInput.set('');
    this.selectedFile.set(null);
    this.adjustTextareaHeight();
  }

  /**
   * Handle video generation with Sora models
   */
  private async handleVideoGeneration(prompt: string): Promise<void> {
    const currentModel = this.llmService.selectedModel();
    const modelId = currentModel?.id || 'sora-2';
    
    // Add user message
    this.llmService.messages.update(msgs => [...msgs, {
      role: 'user' as const,
      text: prompt,
    }]);
    
    // Add placeholder for model response
    this.llmService.messages.update(msgs => [...msgs, {
      role: 'model' as const,
      text: 'Generating video...',
      video: {
        url: '',
        jobId: '',
        status: 'queued' as const,
        progress: 0,
        model: modelId.includes('sora-2-pro') ? 'sora-2-pro' : 'sora-2',
        prompt: prompt,
        seconds: 4,
        size: '1280x720',
      }
    }]);
    
    this.userInput.set('');
    this.adjustTextareaHeight();
    
    // Generate video
    const videoData = await this.llmService.generateVideo(prompt, {
      model: modelId.includes('sora-2-pro') ? 'sora-2-pro' : 'sora-2',
      seconds: 4,
      size: '1280x720',
    });
    
    // Update the model message with result
    this.llmService.messages.update(msgs => {
      const newMsgs = [...msgs];
      const lastMsg = newMsgs[newMsgs.length - 1];
      if (lastMsg && lastMsg.role === 'model') {
        if (videoData) {
          newMsgs[newMsgs.length - 1] = {
            ...lastMsg,
            text: `Video generated successfully! Duration: ${videoData.seconds}s, Resolution: ${videoData.size}`,
            video: videoData,
          };
        } else {
          newMsgs[newMsgs.length - 1] = {
            ...lastMsg,
            text: `Video generation failed: ${this.videoError() || 'Unknown error'}`,
            video: {
              ...lastMsg.video!,
              status: 'failed',
              error: this.videoError() || 'Unknown error',
            },
          };
        }
      }
      return newMsgs;
    });
  }

  /**
   * Upload file content to RAG knowledge base
   */
  private async uploadFileToRAG(filename: string, content: string): Promise<void> {
    this.ragIndexingStatus.set(`Indexing ${filename}...`);
    
    try {
      const result = await this.llmService.uploadToRAG(content, filename);
      
      if (result) {
        this.ragIndexingStatus.set(`Indexed ${result.chunksIndexed} chunks from ${filename}`);
        // Clear status after a short delay
        setTimeout(() => this.ragIndexingStatus.set(null), 3000);
      } else {
        this.ragIndexingStatus.set('Indexing failed');
        setTimeout(() => this.ragIndexingStatus.set(null), 5000);
      }
    } catch (error) {
      console.error('[RAG Upload]', error);
      this.ragIndexingStatus.set('Indexing error');
      setTimeout(() => this.ragIndexingStatus.set(null), 5000);
    }
  }

  onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    if (input.files && input.files.length > 0) {
      const file = input.files[0];
      const reader = new FileReader();
      
      if (file.type.startsWith('image/')) {
          reader.onload = (e) => {
            const content = e.target?.result as string;
            this.selectedFile.set({
              name: file.name,
              content: content,
              type: 'image'
            });
            input.value = '';
          };
          reader.readAsDataURL(file);
      } else {
          reader.onload = (e) => {
            const content = e.target?.result as string;
            this.selectedFile.set({
              name: file.name,
              content: content,
              type: 'text'
            });
            input.value = '';
          };
          reader.readAsText(file);
      }
    }
  }

  removeFile(): void {
    this.selectedFile.set(null);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  parseToolResult(result: unknown): any {
    if (typeof result === 'object' && result !== null) return result;
    try {
      return JSON.parse(result as string);
    } catch {
      return result;
    }
  }

  openImageInNewTab(url: string): void {
    window.open(url, '_blank');
  }

  openFullscreenImage(img: { url: string; prompt?: string; model?: string; tokens?: number }): void {
    this.fullscreenImage.set(img);
  }

  closeFullscreenImage(): void {
    this.fullscreenImage.set(null);
  }

  /**
   * Toggle collapsed state for a tool result
   */
  toggleToolCollapse(messageIndex: number, toolIndex: number): void {
    const key = `${messageIndex}-${toolIndex}`;
    this.collapsedTools.update(set => {
      const newSet = new Set(set);
      if (newSet.has(key)) {
        newSet.delete(key);
      } else {
        newSet.add(key);
      }
      return newSet;
    });
  }

  /**
   * Check if a tool result is collapsed
   */
  isToolCollapsed(messageIndex: number, toolIndex: number): boolean {
    return this.collapsedTools().has(`${messageIndex}-${toolIndex}`);
  }

  scrollToBottom(): void {
    setTimeout(() => {
       try {
        const element = this.chatContainer().nativeElement;
        element.scrollTop = element.scrollHeight;
      } catch (err) { 
        console.error("Could not scroll to bottom", err);
      }
    }, 0);
  }

  handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      this.sendMessage();
    }
  }

  adjustTextareaHeight(): void {
    const textarea = this.textArea().nativeElement;
    textarea.style.height = 'auto'; // Reset height
    textarea.style.height = `${textarea.scrollHeight}px`; // Set to content height
  }

  onInput(event?: Event): void {
    if (event) {
        const input = event.target as HTMLTextAreaElement;
        this.userInput.set(input.value);
    }
    this.adjustTextareaHeight();
  }

  /**
   * Extract indexed file names from message text
   */
  getIndexedFiles(text: string): string[] {
    const files: string[] = [];
    const regex = /\[Attached and indexed: (.+?)\]/g;
    let match;
    while ((match = regex.exec(text)) !== null) {
      files.push(match[1]);
    }
    return files;
  }

  /**
   * Get message text without the indexed file markers
   */
  getCleanMessageText(text: string): string {
    return text.replace(/\n*\[Attached and indexed: .+?\]/g, '').trim();
  }

  /**
   * Check if message has indexed files
   */
  hasIndexedFiles(text: string): boolean {
    return /\[Attached and indexed: .+?\]/.test(text);
  }

  /**
   * Convert base64 audio data to a playable data URL
   */
  getAudioDataUrl(base64Data: string, format: string): string {
    const mimeType = format === 'wav' ? 'audio/wav' : 
                     format === 'mp3' ? 'audio/mpeg' : 
                     format === 'ogg' ? 'audio/ogg' : 
                     format === 'pcm16' ? 'audio/wav' : // PCM16 as WAV
                     `audio/${format}`;
    return `data:${mimeType};base64,${base64Data}`;
  }

  /**
   * Read aloud a message using TTS (gpt-4o-mini-tts)
   */
  async readAloud(messageIndex: number): Promise<void> {
    const messages = this.messages();
    const message = messages[messageIndex];
    
    if (!message || message.role !== 'model' || !message.text) {
      return;
    }

    this.ttsLoadingIndex.set(messageIndex);

    try {
      const audioData = await this.llmService.textToSpeech(message.text, {
        model: 'gpt-4o-mini-tts',
        voice: 'alloy',
        format: 'mp3'
      });

      if (audioData) {
        // Update the message with audio data
        this.llmService.messages.update(msgs => {
          const newMsgs = [...msgs];
          newMsgs[messageIndex] = {
            ...newMsgs[messageIndex],
            audio: audioData
          };
          return newMsgs;
        });
      }
    } finally {
      this.ttsLoadingIndex.set(null);
    }
  }
}




