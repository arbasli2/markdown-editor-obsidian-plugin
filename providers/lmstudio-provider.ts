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
	StreamChunk,
	ChatMessage
} from './base-provider';

/**
 * LMStudio AI Provider
 * Implements the provider interface for LMStudio local AI service with OpenAI-compatible API
 */
export class LMStudioProvider extends BaseProvider {
	constructor(config: ProviderConfig) {
		super({
			baseUrl: 'http://localhost:1234',
			apiKey: 'lm-studio', // LMStudio uses this as a placeholder
			timeout: 60000,
			...config
		});
	}

	getName(): string {
		return 'lmstudio';
	}

	getDisplayName(): string {
		return 'LM Studio (Local)';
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
		console.log(`Testing LMStudio connection at: ${this.config.baseUrl}`);
		
		try {
			// First try with requestUrl (Obsidian's method)
			const response = await requestUrl({
				url: `${this.config.baseUrl}/v1/models`,
				method: 'GET',
				headers: {
					'Content-Type': 'application/json',
					'Authorization': `Bearer ${this.config.apiKey}`
				}
			});
			
			if (response.status === 200) {
				const data = response.json;
				const models = data?.data || [];
				return {
					success: true,
					message: `Connected successfully. Found ${models.length} models.`,
					details: {
						method: 'requestUrl',
						status: response.status,
						modelCount: models.length,
						models: models.map((m: any) => m.id).slice(0, 5)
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
			console.log('requestUrl failed, trying fetch:', requestUrlError);
			
			// Fallback to fetch (might work in some environments)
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
				} else {
					return {
						success: false,
						message: `Server responded with status ${response.status}`,
						details: { method: 'fetch', status: response.status }
					};
				}
			} catch (fetchError) {
				console.error(`Both requestUrl and fetch failed:`, {
					requestUrlError: requestUrlError.message,
					fetchError: fetchError.message
				});
				
				return {
					success: false,
					message: `Cannot connect to LMStudio server at ${this.config.baseUrl}`,
					details: {
						requestUrlError: requestUrlError.message,
						fetchError: fetchError.message,
						suggestions: [
							'Make sure LM Studio is running',
							'Check if the local server is started in LM Studio',
							'Verify the port number (default: 1234)',
							'Check firewall settings'
						]
					}
				};
			}
		}
	}

	async getAvailableModels(): Promise<ModelInfo[]> {
		try {
			const response = await requestUrl({
				url: `${this.config.baseUrl}/v1/models`,
				method: 'GET',
				headers: {
					'Content-Type': 'application/json',
					'Authorization': `Bearer ${this.config.apiKey}`
				}
			});

			if (response.status === 200) {
				const data = response.json;
				const models: ModelInfo[] = [];
				
				for (const model of data.data || []) {
					const modelId = model.id || '';
					if (modelId) {
						// Determine if it's an embedding model based on name
						const isEmbeddingModel = modelId.toLowerCase().includes('embed');
						models.push({
							id: modelId,
							name: modelId,
							type: isEmbeddingModel ? 'embedding' : 'generation',
							description: model.object || 'LMStudio Model'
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
			console.log(`LMStudio generateText - Request ID: ${reqId}`);
			console.log(`  - Model: ${model}`);
			console.log(`  - Prompt length: ${prompt.length}`);
			console.log(`  - Options:`, options);
			
			const messages: ChatMessage[] = [];
			
			// Handle thinking mode through system prompt modification
			let systemPrompt = options.systemPrompt || '';
			if (options.enableThinking === false) {
				// Add instruction to disable reasoning/thinking output
				const thinkingInstruction = 'Provide direct answers without showing your reasoning process, step-by-step thinking, or internal thoughts.';
				systemPrompt = systemPrompt 
					? `${systemPrompt}\n\n${thinkingInstruction}`
					: thinkingInstruction;
			}
			
			if (systemPrompt) {
				messages.push({ role: 'system', content: systemPrompt });
			}
			messages.push({ role: 'user', content: prompt });
			
			const requestBody = {
				model: model,
				messages: messages,
				temperature: options.temperature || 0.7,
				max_tokens: options.maxTokens || 500,
				stream: false
			};
			
			const response = await requestUrl({
				url: `${this.config.baseUrl}/v1/chat/completions`,
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					'Authorization': `Bearer ${this.config.apiKey}`
				},
				body: JSON.stringify(requestBody)
			});
			
			this.unregisterRequest(reqId);
			
			if (response.status === 200) {
				const data = response.json;
				const content = data.choices?.[0]?.message?.content || '';
				
				return {
					text: content,
					usage: {
						promptTokens: data.usage?.prompt_tokens || 0,
						completionTokens: data.usage?.completion_tokens || 0,
						totalTokens: data.usage?.total_tokens || 0
					},
					finishReason: data.choices?.[0]?.finish_reason || 'stop'
				};
			} else {
				throw new Error(`HTTP ${response.status}: ${response.text || 'Unknown error'}`);
			}
		} catch (error) {
			this.unregisterRequest(reqId);
			console.error(`LMStudio generateText error:`, error);
			throw error;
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
			console.log(`LMStudio generateTextStreaming - Request ID: ${reqId}`);
			
			const messages: ChatMessage[] = [];
			
			// Handle thinking mode through system prompt modification
			let systemPrompt = options.systemPrompt || '';
			if (options.enableThinking === false) {
				// Add instruction to disable reasoning/thinking output
				const thinkingInstruction = 'Provide direct answers without showing your reasoning process, step-by-step thinking, or internal thoughts.';
				systemPrompt = systemPrompt 
					? `${systemPrompt}\n\n${thinkingInstruction}`
					: thinkingInstruction;
			}
			
			if (systemPrompt) {
				messages.push({ role: 'system', content: systemPrompt });
			}
			messages.push({ role: 'user', content: prompt });
			
			const requestBody = {
				model: model,
				messages: messages,
				temperature: options.temperature || 0.7,
				max_tokens: options.maxTokens || 500,
				stream: true
			};
			
			// Try to use requestUrl with SSE parsing
			try {
				console.log('Attempting streaming with requestUrl...');
				
				const response = await requestUrl({
					url: `${this.config.baseUrl}/v1/chat/completions`,
					method: 'POST',
					headers: {
						'Content-Type': 'application/json',
						'Authorization': `Bearer ${this.config.apiKey}`
					},
					body: JSON.stringify(requestBody)
				});
				
				if (response.status === 200) {
					let fullContent = '';
					let usage = null;
					let finishReason = 'stop';
					
					// Parse SSE response format
					const responseText = response.text || '';
					console.log('Raw response text preview:', responseText.substring(0, 200));
					
					// Check if this is SSE format (starts with "data:")
					if (responseText.startsWith('data:')) {
						console.log('Detected SSE format, parsing streaming data...');
						
						// Split by lines and process each SSE event
						const lines = responseText.split('\n');
						
						for (const line of lines) {
							if (line.startsWith('data: ')) {
								const jsonStr = line.substring(6); // Remove "data: " prefix
								
								if (jsonStr.trim() === '[DONE]') {
									console.log('Received [DONE] marker');
									break;
								}
								
								try {
									const chunk = JSON.parse(jsonStr);
									const delta = chunk.choices?.[0]?.delta;
									
									if (delta?.content) {
										fullContent += delta.content;
										
										if (onChunk) {
											onChunk({
												text: delta.content,
												isComplete: false,
												metadata: { requestId: reqId }
											});
										}
									}
									
									// Capture usage and finish reason from the last chunk
									if (chunk.usage) {
										usage = chunk.usage;
									}
									if (chunk.choices?.[0]?.finish_reason) {
										finishReason = chunk.choices[0].finish_reason;
									}
								} catch (parseError) {
									console.warn('Failed to parse SSE chunk:', jsonStr, parseError);
								}
							}
						}
						
						// Send completion signal
						if (onChunk) {
							onChunk({
								text: '',
								isComplete: true,
								metadata: { requestId: reqId }
							});
						}
					} else {
						// Not SSE format, try parsing as regular JSON
						console.log('Not SSE format, parsing as regular JSON response...');
						try {
							const data = JSON.parse(responseText);
							fullContent = data.choices?.[0]?.message?.content || '';
							usage = data.usage;
							finishReason = data.choices?.[0]?.finish_reason || 'stop';
							
							// Simulate streaming for regular response
							if (fullContent && onChunk) {
								const words = fullContent.split(' ');
								
								for (let i = 0; i < words.length; i++) {
									const word = words[i] + (i < words.length - 1 ? ' ' : '');
									
									onChunk({
										text: word,
										isComplete: false,
										metadata: { requestId: reqId }
									});
									
									await new Promise(resolve => setTimeout(resolve, 30));
								}
								
								onChunk({
									text: '',
									isComplete: true,
									metadata: { requestId: reqId }
								});
							}
						} catch (jsonError) {
							console.error('Failed to parse response as JSON:', jsonError);
							throw new Error(`Invalid response format: ${jsonError.message}`);
						}
					}
					
					this.unregisterRequest(reqId);
					
					return {
						text: fullContent,
						usage: {
							promptTokens: usage?.prompt_tokens || 0,
							completionTokens: usage?.completion_tokens || 0,
							totalTokens: usage?.total_tokens || 0
						},
						finishReason: finishReason
					};
				} else {
					throw new Error(`HTTP ${response.status}: ${response.text || 'Unknown error'}`);
				}
			} catch (requestUrlError) {
				console.log('requestUrl with SSE parsing failed, falling back to non-streaming...', requestUrlError);
				
				// Fallback: Use non-streaming requestUrl
				const fallbackRequestBody = {
					...requestBody,
					stream: false
				};
				
				const response = await requestUrl({
					url: `${this.config.baseUrl}/v1/chat/completions`,
					method: 'POST',
					headers: {
						'Content-Type': 'application/json',
						'Authorization': `Bearer ${this.config.apiKey}`
					},
					body: JSON.stringify(fallbackRequestBody)
				});
				
				if (response.status === 200) {
					const data = response.json;
					const content = data.choices?.[0]?.message?.content || '';
					
					// Simulate streaming by sending chunks
					if (content && onChunk) {
						const words = content.split(' ');
						
						for (let i = 0; i < words.length; i++) {
							const word = words[i] + (i < words.length - 1 ? ' ' : '');
							
							onChunk({
								text: word,
								isComplete: false,
								metadata: { requestId: reqId }
							});
							
							// Small delay to simulate streaming
							await new Promise(resolve => setTimeout(resolve, 30));
						}
						
						// Send completion chunk
						onChunk({
							text: '',
							isComplete: true,
							metadata: { requestId: reqId }
						});
					}
					
					this.unregisterRequest(reqId);
					
					return {
						text: content,
						usage: {
							promptTokens: data.usage?.prompt_tokens || 0,
							completionTokens: data.usage?.completion_tokens || 0,
							totalTokens: data.usage?.total_tokens || 0
						},
						finishReason: data.choices?.[0]?.finish_reason || 'stop'
					};
				} else {
					throw new Error(`HTTP ${response.status}: ${response.text || 'Unknown error'}`);
				}
			}
		} catch (error) {
			this.unregisterRequest(reqId);
			console.error(`LMStudio generateTextStreaming error:`, error);
			throw error;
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
			console.log(`LMStudio getEmbedding - Request ID: ${reqId}`);
			console.log(`  - Model: ${model}`);
			console.log(`  - Text length: ${text.length}`);
			
			const requestBody = {
				model: model,
				input: text
			};
			
			const response = await requestUrl({
				url: `${this.config.baseUrl}/v1/embeddings`,
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					'Authorization': `Bearer ${this.config.apiKey}`
				},
				body: JSON.stringify(requestBody)
			});
			
			this.unregisterRequest(reqId);
			
			if (response.status === 200) {
				const data = response.json;
				const embedding = data.data?.[0]?.embedding || [];
				
				return {
					embedding: embedding,
					usage: {
						promptTokens: data.usage?.prompt_tokens || 0,
						totalTokens: data.usage?.total_tokens || 0
					}
				};
			} else {
				throw new Error(`HTTP ${response.status}: ${response.text || 'Unknown error'}`);
			}
		} catch (error) {
			this.unregisterRequest(reqId);
			console.error(`LMStudio getEmbedding error:`, error);
			throw error;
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
		
		return `${size.toFixed(1)} ${units[unitIndex]}`;
	}
}
