import { Component, computed, input } from '@angular/core';

type InputModality = 'text' | 'image' | 'audio' | 'video' | 'file';
type OutputModality = 'text' | 'image' | 'audio' | 'video' | 'tts';
type Feature = 'tool_use' | 'computer_use' | 'reasoning' | 'embedding' | 'json_mode' | 'streaming' | 'realtime' | 'tts' | 'transcription' | 'diarization';

interface BadgeConfig {
  icon: string;
  label: string;
  color: string;
  type: 'input' | 'output' | 'feature';
}

/**
 * Component for displaying model capabilities as visual badges
 * Shows input modalities, output modalities, and features with clear visual distinction
 */
@Component({
  selector: 'app-capability-badges',
  standalone: true,
  template: `
    <div class="flex flex-wrap gap-1" [class]="containerClass()">
      @for (badge of visibleBadges(); track badge.label) {
        <span
          [class]="badgeClass(badge)"
          [title]="badge.label"
        >
          <span class="text-xs">{{ badge.icon }}</span>
          @if (showLabels()) {
            <span class="text-xs">{{ badge.label }}</span>
          }
        </span>
      }
    </div>
  `,
})
export class CapabilityBadgesComponent {
  /** Input modalities the model accepts */
  inputModalities = input<InputModality[]>([]);
  
  /** Output modalities the model can produce */
  outputModalities = input<OutputModality[]>([]);
  
  /** Special features the model supports */
  features = input<Feature[]>([]);
  
  /** Whether to show text labels alongside icons */
  showLabels = input<boolean>(false);
  
  /** Display mode */
  mode = input<'compact' | 'full'>('compact');
  
  /** Custom container class */
  containerClass = input<string>('');

  /** Badge configurations for all capability types */
  private readonly inputBadges: Record<InputModality, BadgeConfig> = {
    text: { icon: '📝', label: 'Text Input', color: 'bg-blue-500/20 text-blue-300 border-blue-500/30', type: 'input' },
    image: { icon: '🖼️', label: 'Image Input', color: 'bg-purple-500/20 text-purple-300 border-purple-500/30', type: 'input' },
    audio: { icon: '🎤', label: 'Audio Input', color: 'bg-green-500/20 text-green-300 border-green-500/30', type: 'input' },
    video: { icon: '🎬', label: 'Video Input', color: 'bg-red-500/20 text-red-300 border-red-500/30', type: 'input' },
    file: { icon: '📎', label: 'File Input', color: 'bg-yellow-500/20 text-yellow-300 border-yellow-500/30', type: 'input' },
  };

  private readonly outputBadges: Record<OutputModality, BadgeConfig> = {
    text: { icon: '💬', label: 'Text Output', color: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/30', type: 'output' },
    image: { icon: '🎨', label: 'Image Output', color: 'bg-pink-500/20 text-pink-300 border-pink-500/30', type: 'output' },
    audio: { icon: '🔊', label: 'Audio Output', color: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30', type: 'output' },
    video: { icon: '🎬', label: 'Video Output', color: 'bg-red-500/20 text-red-300 border-red-500/30', type: 'output' },
    tts: { icon: '🗣️', label: 'Text-to-Speech', color: 'bg-lime-500/20 text-lime-300 border-lime-500/30', type: 'output' },
  };

  private readonly featureBadges: Record<Feature, BadgeConfig> = {
    tool_use: { icon: '🔧', label: 'Tools', color: 'bg-orange-500/20 text-orange-300 border-orange-500/30', type: 'feature' },
    computer_use: { icon: '🖥️', label: 'Computer Use', color: 'bg-indigo-500/20 text-indigo-300 border-indigo-500/30', type: 'feature' },
    reasoning: { icon: '🧠', label: 'Reasoning', color: 'bg-violet-500/20 text-violet-300 border-violet-500/30', type: 'feature' },
    embedding: { icon: '📊', label: 'Embedding', color: 'bg-teal-500/20 text-teal-300 border-teal-500/30', type: 'feature' },
    json_mode: { icon: '{ }', label: 'JSON Mode', color: 'bg-slate-500/20 text-slate-300 border-slate-500/30', type: 'feature' },
    streaming: { icon: '⚡', label: 'Streaming', color: 'bg-amber-500/20 text-amber-300 border-amber-500/30', type: 'feature' },
    realtime: { icon: '📡', label: 'Realtime', color: 'bg-rose-500/20 text-rose-300 border-rose-500/30', type: 'feature' },
    tts: { icon: '🗣️', label: 'Text-to-Speech', color: 'bg-lime-500/20 text-lime-300 border-lime-500/30', type: 'feature' },
    transcription: { icon: '📝', label: 'Transcription', color: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/30', type: 'feature' },
    diarization: { icon: '👥', label: 'Diarization', color: 'bg-fuchsia-500/20 text-fuchsia-300 border-fuchsia-500/30', type: 'feature' },
  };

  /** Compute visible badges based on mode */
  visibleBadges = computed(() => {
    const badges: BadgeConfig[] = [];
    
    // In compact mode, skip 'text' input/output as they're nearly universal
    const isCompact = this.mode() === 'compact';

    // Input modalities (arrow indicates direction)
    for (const mod of this.inputModalities()) {
      if (isCompact && mod === 'text') continue;
      const badge = this.inputBadges[mod];
      if (badge) badges.push({ ...badge, icon: '→' + badge.icon });
    }

    // Output modalities
    for (const mod of this.outputModalities()) {
      if (isCompact && mod === 'text') continue;
      const badge = this.outputBadges[mod];
      if (badge) badges.push({ ...badge, icon: badge.icon + '→' });
    }

    // Features (most important ones first)
    const featurePriority: Feature[] = ['tool_use', 'reasoning', 'computer_use', 'tts', 'transcription', 'diarization', 'embedding', 'json_mode', 'streaming', 'realtime'];
    for (const feat of featurePriority) {
      if (this.features().includes(feat)) {
        // In compact mode, skip streaming as it's common
        if (isCompact && feat === 'streaming') continue;
        const badge = this.featureBadges[feat];
        if (badge) badges.push(badge);
      }
    }

    return badges;
  });

  /** Generate CSS classes for a badge */
  badgeClass(badge: BadgeConfig): string {
    const baseClasses = 'inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border';
    return `${baseClasses} ${badge.color}`;
  }
}
