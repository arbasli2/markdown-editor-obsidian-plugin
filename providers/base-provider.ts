/**
 * Base interface for AI service providers
 * This abstraction layer allows support for multiple AI services like Ollama, LMStudio, OpenAI, etc.
 */

export interface ChatMessage {
	role: 'user' | 'assistant' | 'system';
	content: string;
}

export interface GenerationOptions {
	temperature?: number;
	maxTokens?: number;
	systemPrompt?: string;
	stream?: boolean;
	seed?: number;
	enableThinking?: boolean;
}

export interface EmbeddingOptions {
	model?: string;
}

export interface ModelInfo {
	id: string;
	name: string;
	type: 'generation' | 'embedding' | 'both';
	size?: string;
	description?: string;
}

export interface ProviderCapabilities {
	supportsChat: boolean;
	supportsCompletion: boolean;
	supportsEmbedding: boolean;
	supportsStreaming: boolean;
	supportsSystemPrompts: boolean;
	supportsTemperature: boolean;
	supportsMaxTokens: boolean;
	supportsSeed: boolean;
}

export interface ProviderConfig {
	baseUrl: string;
	apiKey?: string;
	timeout?: number;
	[key: string]: any; // Allow provider-specific config
}

export interface GenerationResponse {
	text: string;
	usage?: {
		promptTokens: number;
		completionTokens: number;
		totalTokens: number;
	};
	finishReason?: string;
}

export interface EmbeddingResponse {
	embedding: number[];
	usage?: {
		promptTokens: number;
		totalTokens: number;
	};
}

export interface StreamChunk {
	text: string;
	isComplete: boolean;
	metadata?: any;
}

/**
 * Base class for all AI service providers
 */
export abstract class BaseProvider {
	protected config: ProviderConfig;
	protected abortControllers: Map<string, AbortController> = new Map();

	constructor(config: ProviderConfig) {
		this.config = config;
	}

	// Abstract methods that each provider must implement
	abstract getCapabilities(): ProviderCapabilities;
	abstract getName(): string;
	abstract getDisplayName(): string;
	abstract testConnection(): Promise<{ success: boolean; message: string; details?: any }>;
	abstract getAvailableModels(): Promise<ModelInfo[]>;
	abstract generateText(prompt: string, model: string, options?: GenerationOptions, requestId?: string): Promise<GenerationResponse>;
	abstract generateTextStreaming(
		prompt: string, 
		model: string, 
		options?: GenerationOptions, 
		onChunk?: (chunk: StreamChunk) => void, 
		requestId?: string
	): Promise<GenerationResponse>;
	abstract getEmbedding(text: string, model: string, options?: EmbeddingOptions, requestId?: string): Promise<EmbeddingResponse>;

	// Common functionality
	updateConfig(config: Partial<ProviderConfig>): void {
		this.config = { ...this.config, ...config };
	}

	getConfig(): ProviderConfig {
		return { ...this.config };
	}

	cancelRequest(requestId: string): boolean {
		const controller = this.abortControllers.get(requestId);
		if (controller) {
			controller.abort();
			this.abortControllers.delete(requestId);
			return true;
		}
		return false;
	}

	cancelAllRequests(): number {
		const count = this.abortControllers.size;
		this.abortControllers.forEach(controller => controller.abort());
		this.abortControllers.clear();
		return count;
	}

	getActiveRequestCount(): number {
		return this.abortControllers.size;
	}

	protected createRequestId(): string {
		return `req_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
	}

	protected registerRequest(requestId: string): AbortController {
		const controller = new AbortController();
		this.abortControllers.set(requestId, controller);
		return controller;
	}

	protected unregisterRequest(requestId: string): void {
		this.abortControllers.delete(requestId);
	}

	// Utility methods
	public filterGenerationModels(models: ModelInfo[]): ModelInfo[] {
		return models.filter(model => model.type === 'generation' || model.type === 'both');
	}

	public filterEmbeddingModels(models: ModelInfo[]): ModelInfo[] {
		return models.filter(model => model.type === 'embedding' || model.type === 'both');
	}

	// Chat-style generation (for providers that support it)
	async generateChatCompletion(
		messages: ChatMessage[], 
		model: string, 
		options?: GenerationOptions, 
		requestId?: string
	): Promise<GenerationResponse> {
		// Default implementation converts chat to a single prompt
		// Providers can override this for native chat support
		const systemPrompt = messages.find(m => m.role === 'system')?.content;
		const userMessages = messages.filter(m => m.role === 'user' || m.role === 'assistant');
		
		let prompt = '';
		for (const msg of userMessages) {
			prompt += `${msg.role === 'user' ? 'User' : 'Assistant'}: ${msg.content}\n`;
		}
		prompt += 'Assistant: ';

		return this.generateText(prompt, model, { ...options, systemPrompt }, requestId);
	}
}
