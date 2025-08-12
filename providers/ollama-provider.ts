import { requestUrl } from 'obsidian';
import { 
	BaseProvider, 
	ProviderCapabilities, 
	ProviderConfig, 
	ModelInfo, 
	GenerationOptions, 
	EmbeddingOptions, 
	GenerationResponse, 
	EmbeddingResponse, 
	StreamChunk 
} from './base-provider';

/**
 * Ollama AI Provider
 * Implements the provider interface for Ollama local AI service
 */
export class OllamaProvider extends BaseProvider {
	constructor(config: ProviderConfig) {
		super({
			baseUrl: 'http://localhost:11434',
			timeout: 60000,
			...config
		});
	}

	getName(): string {
		return 'ollama';
	}

	getDisplayName(): string {
		return 'Ollama (Local)';
	}

	getCapabilities(): ProviderCapabilities {
		return {
			supportsChat: true,
			supportsCompletion: true,
			supportsEmbedding: true,
			supportsStreaming: true,
			supportsSystemPrompts: true,
			supportsTemperature: true,
			supportsMaxTokens: true,
			supportsSeed: true
		};
	}

	async testConnection(): Promise<{ success: boolean; message: string; details?: any }> {
		console.log(`Testing Ollama connection at: ${this.config.baseUrl}`);
		
		try {
			// First try with requestUrl (Obsidian's method)
			const response = await requestUrl({
				url: `${this.config.baseUrl}/api/tags`,
				method: 'GET',
				headers: {
					'Content-Type': 'application/json'
				}
			});
			
			if (response.status === 200) {
				const models = response.json?.models || [];
				return {
					success: true,
					message: `Connected successfully. Found ${models.length} models.`,
					details: {
						method: 'requestUrl',
						status: response.status,
						modelCount: models.length,
						models: models.map((m: any) => m.name).slice(0, 5) // First 5 models
					}
				};
			} else {
				return {
					success: false,
					message: `Server responded with status ${response.status}`,
					details: { method: 'requestUrl', status: response.status }
				};
			}
		} catch (requestUrlError) {
			console.log(`requestUrl failed, trying fetch:`, requestUrlError);
			
			// Try with fetch (for streaming compatibility)
			try {
				const fetchResponse = await fetch(`${this.config.baseUrl}/api/tags`, {
					method: 'GET',
					headers: {
						'Content-Type': 'application/json'
					}
				});
				
				if (fetchResponse.ok) {
					const data = await fetchResponse.json();
					const models = data?.models || [];
					return {
						success: true,
						message: `Connected successfully via fetch. Found ${models.length} models.`,
						details: {
							method: 'fetch',
							status: fetchResponse.status,
							modelCount: models.length,
							models: models.map((m: any) => m.name).slice(0, 5)
						}
					};
				} else {
					return {
						success: false,
						message: `Fetch responded with status ${fetchResponse.status}`,
						details: { method: 'fetch', status: fetchResponse.status }
					};
				}
			} catch (fetchError) {
				console.error(`Both requestUrl and fetch failed:`, {
					requestUrlError: requestUrlError.message,
					fetchError: fetchError.message
				});
				
				return {
					success: false,
					message: `Cannot connect to Ollama server at ${this.config.baseUrl}`,
					details: {
						requestUrlError: requestUrlError.message,
						fetchError: fetchError.message,
						suggestions: [
							'Make sure Ollama is running',
							'Check if the URL is correct',
							'Verify firewall settings'
						]
					}
				};
			}
		}
	}

	async getAvailableModels(): Promise<ModelInfo[]> {
		try {
			const response = await requestUrl({
				url: `${this.config.baseUrl}/api/tags`,
				method: 'GET'
			});

			if (response.status === 200) {
				const data = response.json;
				const models: ModelInfo[] = [];
				
				for (const model of data.models || []) {
					const modelName = model.name || '';
					if (modelName) {
						// Determine if it's an embedding model based on name
						const isEmbeddingModel = modelName.toLowerCase().includes('embed');
						models.push({
							id: modelName,
							name: modelName,
							type: isEmbeddingModel ? 'embedding' : 'generation',
							size: model.size ? this.formatSize(model.size) : undefined,
							description: model.details?.parameter_size || undefined
						});
					}
				}
				
				return models.sort((a, b) => a.name.localeCompare(b.name));
			} else {
				console.error(`Error getting models: HTTP ${response.status}`);
				return [];
			}
		} catch (error) {
			console.error(`Error getting available models: ${error}`);
			return [];
		}
	}

	async generateText(
		prompt: string, 
		model: string, 
		options: GenerationOptions = {}, 
		requestId?: string
	): Promise<GenerationResponse> {
		const reqId = requestId || this.createRequestId();
		const controller = this.registerRequest(reqId);
		
		try {
			console.log(`Ollama generateText - Request ID: ${reqId}`);
			console.log(`  - Model: ${model}`);
			console.log(`  - Prompt length: ${prompt.length}`);
			console.log(`  - Options:`, options);
			
			const requestBody: any = {
				model: model,
				prompt: prompt,
				stream: false,
				options: {
					temperature: options.temperature || 0.7,
					// Performance optimizations
					num_predict: options.maxTokens || -1,
					num_ctx: 8192, // Context window
					num_thread: -1, // Use all available threads
					// Add seed if provided
					...(options.seed !== undefined && { seed: options.seed })
				}
			};

			// Add system prompt if provided
			if (options.systemPrompt) {
				requestBody.system = options.systemPrompt;
			}

			// Add thinking parameter for thinking models
			if (options.enableThinking !== undefined) {
				requestBody.think = options.enableThinking;
			}

			// Check if request was cancelled before making the call
			if (controller.signal.aborted) {
				throw new Error('Request was cancelled');
			}

			const response = await requestUrl({
				url: `${this.config.baseUrl}/api/generate`,
				method: 'POST',
				headers: {
					'Content-Type': 'application/json'
				},
				body: JSON.stringify(requestBody)
			});

			if (response.status === 200) {
				const data = response.json;
				return {
					text: data.response || '',
					usage: data.eval_count ? {
						promptTokens: data.prompt_eval_count || 0,
						completionTokens: data.eval_count || 0,
						totalTokens: (data.prompt_eval_count || 0) + (data.eval_count || 0)
					} : undefined,
					finishReason: data.done ? 'stop' : 'length'
				};
			} else {
				throw new Error(`HTTP ${response.status}: ${response.text}`);
			}
		} catch (error) {
			if (error.toString().includes('aborted')) {
				throw new Error('Request was cancelled');
			} else if (error.toString().includes('ECONNREFUSED')) {
				throw new Error(`Cannot connect to Ollama. Please ensure Ollama is running on ${this.config.baseUrl}`);
			}
			throw new Error(`Error connecting to Ollama: ${error}. Check your connection and model selection.`);
		} finally {
			this.unregisterRequest(reqId);
		}
	}

	async generateTextStreaming(
		prompt: string, 
		model: string, 
		options: GenerationOptions = {}, 
		onChunk?: (chunk: StreamChunk) => void,
		requestId?: string
	): Promise<GenerationResponse> {
		const reqId = requestId || this.createRequestId();
		const controller = this.registerRequest(reqId);
		
		try {
			console.log(`Ollama generateTextStreaming - Request ID: ${reqId}`);
			
			const requestBody: any = {
				model: model,
				prompt: prompt,
				stream: true,
				options: {
					temperature: options.temperature || 0.7,
					num_predict: options.maxTokens || -1,
					num_ctx: 8192,
					num_thread: -1,
					...(options.seed !== undefined && { seed: options.seed })
				}
			};

			if (options.systemPrompt) {
				requestBody.system = options.systemPrompt;
			}

			// Add thinking parameter for thinking models
			if (options.enableThinking !== undefined) {
				requestBody.think = options.enableThinking;
			}

			if (controller.signal.aborted) {
				throw new Error('Request was cancelled');
			}

			const response = await fetch(`${this.config.baseUrl}/api/generate`, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json'
				},
				body: JSON.stringify(requestBody),
				signal: controller.signal
			});

			if (!response.ok) {
				throw new Error(`HTTP ${response.status}: ${response.statusText}`);
			}

			const reader = response.body?.getReader();
			if (!reader) {
				throw new Error('No response body reader available');
			}

			const decoder = new TextDecoder();
			let fullText = '';
			let usage: any = undefined;

			try {
				while (true) {
					if (controller.signal.aborted) {
						throw new Error('Request was cancelled');
					}

					const { done, value } = await reader.read();
					if (done) break;

					const chunk = decoder.decode(value, { stream: true });
					const lines = chunk.split('\n').filter(line => line.trim());

					for (const line of lines) {
						try {
							const data = JSON.parse(line);
							if (data.response) {
								fullText += data.response;
								onChunk?.({
									text: data.response,
									isComplete: data.done || false,
									metadata: data
								});
							}
							if (data.done && data.eval_count) {
								usage = {
									promptTokens: data.prompt_eval_count || 0,
									completionTokens: data.eval_count || 0,
									totalTokens: (data.prompt_eval_count || 0) + (data.eval_count || 0)
								};
							}
						} catch (parseError) {
							console.warn('Failed to parse streaming chunk:', parseError);
						}
					}
				}
			} finally {
				reader.releaseLock();
			}

			return {
				text: fullText,
				usage,
				finishReason: 'stop'
			};
		} catch (error) {
			if (error.toString().includes('aborted')) {
				throw new Error('Request was cancelled');
			}
			throw error;
		} finally {
			this.unregisterRequest(reqId);
		}
	}

	async getEmbedding(
		text: string, 
		model: string, 
		options: EmbeddingOptions = {}, 
		requestId?: string
	): Promise<EmbeddingResponse> {
		const reqId = requestId || this.createRequestId();
		const controller = this.registerRequest(reqId);
		
		try {
			console.log(`Ollama getEmbedding - Request ID: ${reqId}`);
			
			// Create deterministic seed from text content
			const crypto = require('crypto');
			const textSeed = parseInt(crypto.createHash('md5').update(text).digest('hex').substring(0, 8), 16);
			
			const requestBody: any = {
				model: model,
				prompt: text.substring(0, 8000), // Limit text length
				options: {
					seed: textSeed  // Always use deterministic seed for consistent embeddings
				}
			};
			
			if (controller.signal.aborted) {
				throw new Error('Request was cancelled');
			}
			
			const response = await requestUrl({
				url: `${this.config.baseUrl}/api/embeddings`,
				method: 'POST',
				headers: {
					'Content-Type': 'application/json'
				},
				body: JSON.stringify(requestBody)
			});

			if (response.status === 200) {
				const data = response.json;
				return {
					embedding: data.embedding || [],
					usage: data.prompt_eval_count ? {
						promptTokens: data.prompt_eval_count,
						totalTokens: data.prompt_eval_count
					} : undefined
				};
			} else {
				throw new Error(`HTTP ${response.status}: ${response.text}`);
			}
		} catch (error) {
			if (error.toString().includes('aborted')) {
				throw new Error('Request was cancelled');
			}
			throw error;
		} finally {
			this.unregisterRequest(reqId);
		}
	}

	private formatSize(bytes: number): string {
		const units = ['B', 'KB', 'MB', 'GB', 'TB'];
		let size = bytes;
		let unitIndex = 0;
		
		while (size >= 1024 && unitIndex < units.length - 1) {
			size /= 1024;
			unitIndex++;
		}
		
		return `${size.toFixed(1)}${units[unitIndex]}`;
	}
}
