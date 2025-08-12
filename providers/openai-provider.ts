import { 
	BaseProvider, 
	ProviderCapabilities, 
	ProviderConfig, 
	ModelInfo, 
	GenerationOptions, 
	EmbeddingOptions, 
	GenerationResponse, 
	EmbeddingResponse, 
	StreamChunk,
	ChatMessage
} from './base-provider';

/**
 * OpenAI API Provider
 * Implements the provider interface for OpenAI's cloud-based API
 */
export class OpenAIProvider extends BaseProvider {
	constructor(config: ProviderConfig) {
		super({
			baseUrl: 'https://api.openai.com',
			timeout: 60000,
			...config
		});
		
		if (!config.apiKey) {
			throw new Error('OpenAI API key is required');
		}
	}

	getName(): string {
		return 'openai';
	}

	getDisplayName(): string {
		return 'OpenAI (Cloud)';
	}

	getCapabilities(): ProviderCapabilities {
		return {
			supportsChat: true,
			supportsCompletion: false, // OpenAI deprecated completion endpoint
			supportsEmbedding: true,
			supportsStreaming: true,
			supportsSystemPrompts: true,
			supportsTemperature: true,
			supportsMaxTokens: true,
			supportsSeed: true
		};
	}

	async testConnection(): Promise<{ success: boolean; message: string; details?: any }> {
		console.log(`Testing OpenAI connection`);
		
		try {
			const response = await fetch(`${this.config.baseUrl}/v1/models`, {
				method: 'GET',
				headers: {
					'Content-Type': 'application/json',
					'Authorization': `Bearer ${this.config.apiKey}`
				}
			});
			
			if (response.ok) {
				const data = await response.json();
				const models = data?.data || [];
				return {
					success: true,
					message: `Connected successfully. Found ${models.length} models.`,
					details: {
						method: 'fetch',
						status: response.status,
						modelCount: models.length,
						models: models.map((m: any) => m.id).slice(0, 5)
					}
				};
			} else if (response.status === 401) {
				return {
					success: false,
					message: 'Invalid API key',
					details: { status: response.status }
				};
			} else {
				return {
					success: false,
					message: `Server responded with status ${response.status}`,
					details: { status: response.status }
				};
			}
		} catch (error) {
			console.error(`OpenAI connection failed:`, error);
			return {
				success: false,
				message: `Cannot connect to OpenAI API`,
				details: {
					error: error.message,
					suggestions: [
						'Check your internet connection',
						'Verify your API key is correct',
						'Check if you have sufficient API credits'
					]
				}
			};
		}
	}

	async getAvailableModels(): Promise<ModelInfo[]> {
		try {
			const response = await fetch(`${this.config.baseUrl}/v1/models`, {
				method: 'GET',
				headers: {
					'Content-Type': 'application/json',
					'Authorization': `Bearer ${this.config.apiKey}`
				}
			});

			if (response.ok) {
				const data = await response.json();
				const models: ModelInfo[] = [];
				
				for (const model of data.data || []) {
					// Categorize models based on their names/capabilities
					let type: 'generation' | 'embedding' | 'both' = 'generation';
					
					if (model.id.includes('embedding') || model.id.includes('ada')) {
						type = 'embedding';
					} else if (model.id.includes('gpt') || model.id.includes('o1')) {
						type = 'generation';
					}
					
					models.push({
						id: model.id,
						name: model.id,
						type: type,
						description: `OpenAI ${model.id}`
					});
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
		// OpenAI deprecated completion endpoint, use chat completion instead
		const messages: ChatMessage[] = [
			{ role: 'user', content: prompt }
		];
		
		return this.generateChatCompletion(messages, model, options, requestId);
	}

	async generateChatCompletion(
		messages: ChatMessage[], 
		model: string, 
		options: GenerationOptions = {}, 
		requestId?: string
	): Promise<GenerationResponse> {
		const reqId = requestId || this.createRequestId();
		const controller = this.registerRequest(reqId);
		
		try {
			console.log(`OpenAI generateChatCompletion - Request ID: ${reqId}`);
			
			// Convert messages to OpenAI format
			const openAIMessages = messages.map(msg => ({
				role: msg.role,
				content: msg.content
			}));

			// Handle system prompt and thinking mode
			let systemPrompt = options.systemPrompt || '';
			
			// For reasoning models (o1, o3 series), thinking mode is handled differently
			const isReasoningModel = model.toLowerCase().includes('o1') || model.toLowerCase().includes('o3');
			
			if (!isReasoningModel && options.enableThinking === false) {
				// For non-reasoning models, add instruction to disable reasoning/thinking output
				const thinkingInstruction = 'Provide direct answers without showing your reasoning process, step-by-step thinking, or internal thoughts.';
				systemPrompt = systemPrompt 
					? `${systemPrompt}\n\n${thinkingInstruction}`
					: thinkingInstruction;
			}

			// Add system prompt as a system message if provided
			if (systemPrompt) {
				openAIMessages.unshift({
					role: 'system',
					content: systemPrompt
				});
			}

			const requestBody: any = {
				model: model,
				messages: openAIMessages,
				temperature: options.temperature || 0.7,
				stream: false
			};

			// For reasoning models, don't set temperature (not supported)
			if (isReasoningModel) {
				delete requestBody.temperature;
				
				// Add reasoning model specific parameters
				// Note: include_reasoning parameter might be available for some reasoning models
				if (options.enableThinking === false) {
					// Some reasoning models may support include_reasoning: false
					requestBody.include_reasoning = false;
				}
			}

			if (options.maxTokens) {
				requestBody.max_tokens = options.maxTokens;
			}

			if (options.seed !== undefined) {
				requestBody.seed = options.seed;
			}

			if (controller.signal.aborted) {
				throw new Error('Request was cancelled');
			}

			const response = await fetch(`${this.config.baseUrl}/v1/chat/completions`, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					'Authorization': `Bearer ${this.config.apiKey}`
				},
				body: JSON.stringify(requestBody),
				signal: controller.signal
			});

			if (response.ok) {
				const data = await response.json();
				const choice = data.choices?.[0];
				return {
					text: choice?.message?.content || '',
					usage: data.usage ? {
						promptTokens: data.usage.prompt_tokens || 0,
						completionTokens: data.usage.completion_tokens || 0,
						totalTokens: data.usage.total_tokens || 0
					} : undefined,
					finishReason: choice?.finish_reason || 'stop'
				};
			} else {
				const errorText = await response.text();
				let errorData;
				try {
					errorData = JSON.parse(errorText);
				} catch {
					errorData = { message: errorText };
				}
				
				if (response.status === 401) {
					throw new Error('Invalid API key');
				} else if (response.status === 429) {
					throw new Error('Rate limit exceeded or quota exhausted');
				} else {
					throw new Error(`HTTP ${response.status}: ${errorData.error?.message || errorText}`);
				}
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

	async generateTextStreaming(
		prompt: string, 
		model: string, 
		options: GenerationOptions = {}, 
		onChunk?: (chunk: StreamChunk) => void,
		requestId?: string
	): Promise<GenerationResponse> {
		// Use chat completion streaming instead of deprecated completion endpoint
		const messages: ChatMessage[] = [
			{ role: 'user', content: prompt }
		];
		
		return this.generateChatCompletionStreaming(messages, model, options, onChunk, requestId);
	}

	async generateChatCompletionStreaming(
		messages: ChatMessage[], 
		model: string, 
		options: GenerationOptions = {}, 
		onChunk?: (chunk: StreamChunk) => void,
		requestId?: string
	): Promise<GenerationResponse> {
		const reqId = requestId || this.createRequestId();
		const controller = this.registerRequest(reqId);
		
		try {
			console.log(`OpenAI generateChatCompletionStreaming - Request ID: ${reqId}`);
			
			const openAIMessages = messages.map(msg => ({
				role: msg.role,
				content: msg.content
			}));

			// Handle system prompt and thinking mode
			let systemPrompt = options.systemPrompt || '';
			
			// For reasoning models (o1, o3 series), thinking mode is handled differently
			const isReasoningModel = model.toLowerCase().includes('o1') || model.toLowerCase().includes('o3');
			
			if (!isReasoningModel && options.enableThinking === false) {
				// For non-reasoning models, add instruction to disable reasoning/thinking output
				const thinkingInstruction = 'Provide direct answers without showing your reasoning process, step-by-step thinking, or internal thoughts.';
				systemPrompt = systemPrompt 
					? `${systemPrompt}\n\n${thinkingInstruction}`
					: thinkingInstruction;
			}

			if (systemPrompt) {
				openAIMessages.unshift({
					role: 'system',
					content: systemPrompt
				});
			}

			const requestBody: any = {
				model: model,
				messages: openAIMessages,
				temperature: options.temperature || 0.7,
				stream: true
			};

			// For reasoning models, don't set temperature (not supported)
			if (isReasoningModel) {
				delete requestBody.temperature;
				
				// Add reasoning model specific parameters
				// Note: include_reasoning parameter might be available for some reasoning models
				if (options.enableThinking === false) {
					// Some reasoning models may support include_reasoning: false
					requestBody.include_reasoning = false;
				}
			}

			if (options.maxTokens) {
				requestBody.max_tokens = options.maxTokens;
			}

			if (options.seed !== undefined) {
				requestBody.seed = options.seed;
			}

			if (controller.signal.aborted) {
				throw new Error('Request was cancelled');
			}

			const response = await fetch(`${this.config.baseUrl}/v1/chat/completions`, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					'Authorization': `Bearer ${this.config.apiKey}`
				},
				body: JSON.stringify(requestBody),
				signal: controller.signal
			});

			if (!response.ok) {
				const errorText = await response.text();
				throw new Error(`HTTP ${response.status}: ${errorText}`);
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
						if (line.startsWith('data: ')) {
							const dataStr = line.slice(6);
							if (dataStr === '[DONE]') {
								continue;
							}
							
							try {
								const data = JSON.parse(dataStr);
								const delta = data.choices?.[0]?.delta;
								if (delta?.content) {
									fullText += delta.content;
									onChunk?.({
										text: delta.content,
										isComplete: data.choices?.[0]?.finish_reason !== null,
										metadata: data
									});
								}
								if (data.usage) {
									usage = {
										promptTokens: data.usage.prompt_tokens || 0,
										completionTokens: data.usage.completion_tokens || 0,
										totalTokens: data.usage.total_tokens || 0
									};
								}
							} catch (parseError) {
								console.warn('Failed to parse streaming chunk:', parseError);
							}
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
			console.log(`OpenAI getEmbedding - Request ID: ${reqId}`);
			
			const requestBody: any = {
				model: model,
				input: text.substring(0, 8000) // Limit text length
			};
			
			if (controller.signal.aborted) {
				throw new Error('Request was cancelled');
			}
			
			const response = await fetch(`${this.config.baseUrl}/v1/embeddings`, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					'Authorization': `Bearer ${this.config.apiKey}`
				},
				body: JSON.stringify(requestBody),
				signal: controller.signal
			});

			if (response.ok) {
				const data = await response.json();
				const embedding = data.data?.[0]?.embedding;
				if (!embedding) {
					throw new Error('No embedding data in response');
				}
				
				return {
					embedding: embedding,
					usage: data.usage ? {
						promptTokens: data.usage.prompt_tokens || 0,
						totalTokens: data.usage.total_tokens || 0
					} : undefined
				};
			} else {
				const errorText = await response.text();
				let errorData;
				try {
					errorData = JSON.parse(errorText);
				} catch {
					errorData = { message: errorText };
				}
				
				if (response.status === 401) {
					throw new Error('Invalid API key');
				} else if (response.status === 429) {
					throw new Error('Rate limit exceeded or quota exhausted');
				} else {
					throw new Error(`HTTP ${response.status}: ${errorData.error?.message || errorText}`);
				}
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
}
