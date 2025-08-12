import { BaseProvider, ProviderConfig, ModelInfo } from './base-provider';
import { OllamaProvider } from './ollama-provider';
import { LMStudioProvider } from './lmstudio-provider';
import { OpenAIProvider } from './openai-provider';

export type ProviderType = 'ollama' | 'lmstudio' | 'openai';

export interface ProviderSettings {
	type: ProviderType;
	name: string;
	displayName: string;
	config: ProviderConfig;
	enabled: boolean;
}

/**
 * Provider Factory and Manager
 * Manages different AI service providers and provides a unified interface
 */
export class ProviderManager {
	private providers: Map<string, BaseProvider> = new Map();
	private activeProvider: BaseProvider | null = null;
	private providerSettings: ProviderSettings[] = [];

	constructor() {
		this.initializeDefaultProviders();
	}

	private initializeDefaultProviders(): void {
		this.providerSettings = [
			{
				type: 'ollama',
				name: 'ollama',
				displayName: 'Ollama (Local)',
				config: {
					baseUrl: 'http://localhost:11434'
				},
				enabled: true
			},
			{
				type: 'lmstudio',
				name: 'lmstudio',
				displayName: 'LM Studio (Local)',
				config: {
					baseUrl: 'http://localhost:1234',
					apiKey: 'lm-studio'
				},
				enabled: false
			},
			{
				type: 'openai',
				name: 'openai',
				displayName: 'OpenAI (Cloud)',
				config: {
					baseUrl: 'https://api.openai.com',
					apiKey: ''
				},
				enabled: false
			}
		];
	}

	/**
	 * Create a provider instance
	 */
	createProvider(type: ProviderType, config: ProviderConfig): BaseProvider {
		switch (type) {
			case 'ollama':
				return new OllamaProvider(config);
			case 'lmstudio':
				return new LMStudioProvider(config);
			case 'openai':
				return new OpenAIProvider(config);
			default:
				throw new Error(`Unknown provider type: ${type}`);
		}
	}

	/**
	 * Get or create a provider instance
	 */
	getProvider(name: string): BaseProvider | null {
		if (this.providers.has(name)) {
			return this.providers.get(name)!;
		}

		const settings = this.providerSettings.find(p => p.name === name);
		if (!settings || !settings.enabled) {
			return null;
		}

		try {
			const provider = this.createProvider(settings.type, settings.config);
			this.providers.set(name, provider);
			return provider;
		} catch (error) {
			console.error(`Failed to create provider ${name}:`, error);
			return null;
		}
	}

	/**
	 * Set the active provider
	 */
	setActiveProvider(name: string): boolean {
		console.log(`ProviderManager - setActiveProvider called with: ${name}`);
		const provider = this.getProvider(name);
		console.log(`ProviderManager - getProvider(${name}) returned: ${provider?.getDisplayName() || 'null'}`);
		if (!provider) {
			const enabledProviders = this.getEnabledProviders().map(p => p.name);
			console.log(`ProviderManager - Provider ${name} not found, available providers:`, enabledProviders);
			return false;
		}
		this.activeProvider = provider;
		console.log(`ProviderManager - Active provider set to: ${this.activeProvider.getDisplayName()}`);
		return true;
	}

	/**
	 * Get the active provider
	 */
	getActiveProvider(): BaseProvider | null {
		return this.activeProvider;
	}

	/**
	 * Get all available provider settings
	 */
	getProviderSettings(): ProviderSettings[] {
		return [...this.providerSettings];
	}

	/**
	 * Update provider settings
	 */
	updateProviderSettings(settings: ProviderSettings[]): void {
		this.providerSettings = [...settings];
		
		// Clear existing provider instances to force recreation with new config
		this.providers.clear();
		
		// If active provider is no longer enabled, clear it
		if (this.activeProvider) {
			const activeSettings = this.providerSettings.find(p => 
				p.name === this.activeProvider?.getName()
			);
			if (!activeSettings || !activeSettings.enabled) {
				this.activeProvider = null;
			}
		}
	}

	/**
	 * Update a specific provider's configuration
	 */
	updateProvider(name: string, config: Partial<ProviderConfig>): boolean {
		const settings = this.providerSettings.find(p => p.name === name);
		if (!settings) {
			return false;
		}

		settings.config = { ...settings.config, ...config };
		
		// Update existing provider instance if it exists
		const provider = this.providers.get(name);
		if (provider) {
			provider.updateConfig(config);
		}

		return true;
	}

	/**
	 * Enable or disable a provider
	 */
	setProviderEnabled(name: string, enabled: boolean): boolean {
		const settings = this.providerSettings.find(p => p.name === name);
		if (!settings) {
			return false;
		}

		settings.enabled = enabled;

		if (!enabled) {
			// Remove provider instance if disabled
			this.providers.delete(name);
			
			// Clear active provider if it's the one being disabled
			if (this.activeProvider?.getName() === name) {
				this.activeProvider = null;
			}
		}

		return true;
	}

	/**
	 * Get enabled providers
	 */
	getEnabledProviders(): ProviderSettings[] {
		return this.providerSettings.filter(p => p.enabled);
	}

	/**
	 * Test connection for all enabled providers
	 */
	async testAllConnections(): Promise<Map<string, { success: boolean; message: string; details?: any }>> {
		const results = new Map();
		const enabledProviders = this.getEnabledProviders();

		for (const settings of enabledProviders) {
			try {
				const provider = this.getProvider(settings.name);
				if (provider) {
					const result = await provider.testConnection();
					results.set(settings.name, result);
				} else {
					results.set(settings.name, {
						success: false,
						message: 'Failed to create provider instance'
					});
				}
			} catch (error) {
				results.set(settings.name, {
					success: false,
					message: `Error testing connection: ${error.message}`
				});
			}
		}

		return results;
	}

	/**
	 * Get models from all enabled providers
	 */
	async getAllAvailableModels(): Promise<Map<string, ModelInfo[]>> {
		const results = new Map();
		const enabledProviders = this.getEnabledProviders();

		for (const settings of enabledProviders) {
			try {
				const provider = this.getProvider(settings.name);
				if (provider) {
					const models = await provider.getAvailableModels();
					results.set(settings.name, models);
				}
			} catch (error) {
				console.error(`Error getting models from ${settings.name}:`, error);
				results.set(settings.name, []);
			}
		}

		return results;
	}

	/**
	 * Cancel all requests across all providers
	 */
	cancelAllRequests(): number {
		let totalCancelled = 0;
		
		this.providers.forEach(provider => {
			totalCancelled += provider.cancelAllRequests();
		});

		return totalCancelled;
	}

	/**
	 * Get total active request count across all providers
	 */
	getTotalActiveRequestCount(): number {
		let total = 0;
		
		this.providers.forEach(provider => {
			total += provider.getActiveRequestCount();
		});

		return total;
	}

	/**
	 * Auto-select the best available provider
	 * Returns the name of the selected provider or null if none available
	 */
	async autoSelectProvider(): Promise<string | null> {
		const enabledProviders = this.getEnabledProviders();
		
		// Test connections and find the first working provider
		for (const settings of enabledProviders) {
			try {
				const provider = this.getProvider(settings.name);
				if (provider) {
					const result = await provider.testConnection();
					if (result.success) {
						this.setActiveProvider(settings.name);
						return settings.name;
					}
				}
			} catch (error) {
				console.warn(`Failed to test provider ${settings.name}:`, error);
			}
		}

		return null;
	}

	/**
	 * Get provider by type
	 */
	getProviderByType(type: ProviderType): BaseProvider | null {
		const settings = this.providerSettings.find(p => p.type === type && p.enabled);
		return settings ? this.getProvider(settings.name) : null;
	}
}

// Export provider types and classes
export { BaseProvider, ProviderCapabilities, ProviderConfig, ModelInfo, GenerationOptions, EmbeddingOptions, GenerationResponse, EmbeddingResponse, StreamChunk, ChatMessage } from './base-provider';
export { OllamaProvider } from './ollama-provider';
export { LMStudioProvider } from './lmstudio-provider';
export { OpenAIProvider } from './openai-provider';
