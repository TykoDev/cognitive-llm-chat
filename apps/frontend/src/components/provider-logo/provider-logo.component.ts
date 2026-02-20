import { Component, computed, input } from '@angular/core';

/**
 * Reusable component for displaying provider logos with fallback
 * Supports all 16+ providers in the system
 */
@Component({
  selector: 'app-provider-logo',
  standalone: true,
  template: `
    @if (hasLogo()) {
      <img
        [src]="logoPath()"
        [alt]="provider() + ' logo'"
        [class]="sizeClass()"
        class="object-contain"
        (error)="onImageError($event)"
      />
    } @else {
      <span
        [class]="sizeClass()"
        class="flex items-center justify-center rounded bg-gray-600 text-white font-semibold uppercase"
        [title]="provider()"
      >
        {{ providerInitial() }}
      </span>
    }
  `,
})
export class ProviderLogoComponent {
  /** Provider identifier (e.g., 'openai', 'anthropic', 'gemini') */
  provider = input.required<string>();
  
  /** Size variant */
  size = input<'sm' | 'md' | 'lg'>('md');

  /** Map of providers to their logo paths */
  private readonly logoMap: Record<string, string> = {
    openai: 'assets/logos/openai.svg',
    anthropic: 'assets/logos/anthropic.svg',
    gemini: 'assets/logos/gemini.svg',
    google: 'assets/logos/gemini.svg',
    azure: 'assets/logos/azure.svg',
    'azure-openai': 'assets/logos/azure.svg',
    openrouter: 'assets/logos/openrouter.svg',
    'openai-compatible': 'assets/logos/openai.svg',
    moonshot: 'assets/logos/moonshot.svg',
    xai: 'assets/logos/xai.svg',
    amazon: 'assets/logos/amazon.svg',
    perplexity: 'assets/logos/perplexity.svg',
    nvidia: 'assets/logos/nvidia.svg',
    deepseek: 'assets/logos/deepseek.svg',
    alibaba: 'assets/logos/alibaba.svg',
    zai: 'assets/logos/zai.svg',
    baidu: 'assets/logos/baidu.svg',
    mistral: 'assets/logos/mistral.svg',
    bytedance: 'assets/logos/bytedance.svg',
    local: 'assets/logos/local.svg',
    ollama: 'assets/logos/ollama.svg',
  };

  /** Check if provider has a known logo */
  hasLogo = computed(() => {
    const p = this.provider().toLowerCase();
    return p in this.logoMap;
  });

  /** Get logo path for provider */
  logoPath = computed(() => {
    const p = this.provider().toLowerCase();
    return this.logoMap[p] || '';
  });

  /** Get first letter of provider for fallback */
  providerInitial = computed(() => {
    return this.provider().charAt(0).toUpperCase();
  });

  /** CSS classes for size */
  sizeClass = computed(() => {
    const sizes = {
      sm: 'w-4 h-4',
      md: 'w-5 h-5',
      lg: 'w-6 h-6',
    };
    return sizes[this.size()];
  });

  /** Handle image load error - hide image */
  onImageError(event: Event) {
    const img = event.target as HTMLImageElement;
    img.style.display = 'none';
    // Force fallback by setting parent's first child visibility
    const parent = img.parentElement;
    if (parent) {
      const fallback = document.createElement('span');
      fallback.className = `${this.sizeClass()} flex items-center justify-center rounded bg-gray-600 text-white font-semibold uppercase`;
      fallback.textContent = this.providerInitial();
      fallback.title = this.provider();
      parent.replaceChild(fallback, img);
    }
  }
}
