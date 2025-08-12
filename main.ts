import { App, Editor, MarkdownView, Modal, Notice, Plugin, PluginSettingTab, Setting, ItemView, WorkspaceLeaf, requestUrl, TFile } from 'obsidian';
import { AIService } from './ai-service';
import { ProviderSettings } from './providers/provider-manager';

/**
 * Enhanced Progress Notice for long-running operations
 */
class ProgressNotice {
	private notice: Notice;
	private progressEl: HTMLElement;
	private statusEl: HTMLElement;
	private messageEl: HTMLElement;

	constructor(message: string, timeout = 0) {
		this.notice = new Notice('', timeout);
		this.setupProgressUI(message);
	}

	private setupProgressUI(initialMessage: string) {
		// Clear existing content
		this.notice.noticeEl.empty();
		
		// Create main container
		const container = this.notice.noticeEl.createEl('div', { cls: 'ai-progress-container' });
		
		// Create message element
		this.messageEl = container.createEl('div', { 
			cls: 'ai-progress-message',
			text: initialMessage 
		});
		
		// Create status element (for progress updates)
		this.statusEl = container.createEl('div', { 
			cls: 'ai-progress-status',
			text: 'Initializing...'
		});
		
		// Create animated progress bar
		this.progressEl = container.createEl('div', { cls: 'ai-progress-bar' });
		const progressInner = this.progressEl.createEl('div', { cls: 'ai-progress-bar-inner' });
		
		// Add pulsing animation CSS
		progressInner.style.animation = 'ai-progress-pulse 1.5s ease-in-out infinite';
	}

	updateProgress(processed: number, total: number, currentItem: string) {
		const percent = Math.round((processed / total) * 100);
		this.statusEl.textContent = `Processing ${processed}/${total} (${percent}%)`;
		
		// Update progress bar width
		const progressInner = this.progressEl.querySelector('.ai-progress-bar-inner') as HTMLElement;
		if (progressInner) {
			progressInner.style.width = `${percent}%`;
			progressInner.style.animation = percent === 100 ? 'none' : 'ai-progress-pulse 1.5s ease-in-out infinite';
		}
		
		// Show current item being processed
		if (currentItem) {
			this.messageEl.textContent = `Processing: ${currentItem}`;
		}
	}

	updateMessage(message: string) {
		this.messageEl.textContent = message;
	}

	updateStatus(status: string) {
		this.statusEl.textContent = status;
	}

	hide() {
		this.notice.hide();
	}
}

interface SimilarNote {
	path: string;
	name: string;
	relative_path: string;
	similarity: number;
}

interface EmbeddingCacheItem {
	embedding: number[];
	mod_time: number;
	created: string;
}

interface EmbeddingCache {
	[key: string]: EmbeddingCacheItem;
}

interface AIMarkdownAssistantSettings {
	generationModel: string;
	embeddingModel: string;
	ollamaUrl: string;
	autoUpdateEmbeddings: boolean;
	maxSimilarNotes: number;
	availableModels: string[];
	lastModelRefresh: number;
	textInputBuffer: string[];
	enableThinking: boolean;
	// UI optimization settings
	streamingBatchSize: number;
	// Provider settings
	providers: ProviderSettings[];
	activeProvider: string;
	// Token limits for different operations
	tokenLimits: {
		// Tag suggestion tokens
		tagSuggestion: {
			thinking: number;
			nonThinking: number;
		};
		// Title suggestion tokens  
		titleSuggestion: {
			thinking: number;
			nonThinking: number;
		};
		// Content summarization tokens
		summarization: {
			thinking: number;
			nonThinking: number;
		};
		// Text polishing tokens
		polishing: {
			thinking: number;
			nonThinking: number;
		};
		// Note template generation tokens
		noteTemplate: {
			thinking: number;
			nonThinking: number;
		};
	};
	// Option to use unlimited tokens (no max token limit)
	useUnlimitedTokens: boolean;
	// UI state for collapsible sections
	tokenLimitsCollapsed: boolean;
	// Chat conversation history
	chatHistory: Array<{
		id: string;
		timestamp: number;
		systemPrompt: string;
		messages: Array<{
			role: 'user' | 'assistant';
			content: string;
			timestamp: number;
		}>;
	}>;
	// Current chat session ID
	currentChatSessionId?: string;
}

const DEFAULT_SETTINGS: AIMarkdownAssistantSettings = {
	generationModel: 'phi4-mini:latest',
	embeddingModel: 'nomic-embed-text:latest',
	ollamaUrl: 'http://localhost:11434',
	autoUpdateEmbeddings: true,
	maxSimilarNotes: 5,
	availableModels: [],
	lastModelRefresh: 0,
	textInputBuffer: [],
	enableThinking: true,
	// UI optimization settings
	streamingBatchSize: 5,
	// Provider settings
	providers: [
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
	],
	activeProvider: 'ollama',
	// Default token limits for different operations
	tokenLimits: {
		tagSuggestion: {
			thinking: 500,
			nonThinking: 100
		},
		titleSuggestion: {
			thinking: 150,
			nonThinking: 50
		},
		summarization: {
			thinking: 400,
			nonThinking: 200
		},
		polishing: {
			thinking: 1200,
			nonThinking: 1000
		},
		noteTemplate: {
			thinking: 600,
			nonThinking: 500
		}
	},
	useUnlimitedTokens: false,
	tokenLimitsCollapsed: true,  // Start collapsed to reduce clutter
	chatHistory: [],
	currentChatSessionId: undefined
};

const VIEW_TYPE_AI_ASSISTANT = "ai-assistant-sidebar";

export default class AIMarkdownAssistantPlugin extends Plugin {
	settings: AIMarkdownAssistantSettings;
	aiService: AIService;
	static textInputBuffer: string[] = []; // Buffer to store previous text inputs

	async onload() {
		await this.loadSettings();

		// Initialize AI service with provider settings
		console.log('AI Assistant - Initializing AI service with providers');
		this.aiService = new AIService(this.settings.providers);
		
		// Set the active provider
		if (this.settings.activeProvider) {
			console.log(`AI Assistant - Setting active provider to: ${this.settings.activeProvider}`);
			
			// Ensure the active provider is enabled
			const activeProviderSettings = this.settings.providers.find(p => p.type === this.settings.activeProvider);
			if (activeProviderSettings && !activeProviderSettings.enabled) {
				console.log(`AI Assistant - Enabling provider: ${this.settings.activeProvider}`);
				activeProviderSettings.enabled = true;
				await this.saveSettings();
			}
			
			const success = this.aiService.setActiveProvider(this.settings.activeProvider);
			console.log(`AI Assistant - Active provider set success: ${success}`);
			const activeProvider = this.aiService.getActiveProvider();
			console.log(`AI Assistant - Confirmed active provider: ${activeProvider?.getDisplayName() || 'None'}`);
		} else {
			// Auto-select the best available provider
			console.log('AI Assistant - No active provider set, auto-selecting...');
			const selectedProvider = await this.aiService.autoSelectProvider();
			if (selectedProvider) {
				this.settings.activeProvider = selectedProvider;
				console.log(`AI Assistant - Auto-selected provider: ${selectedProvider}`);
				await this.saveSettings();
			}
		}
		
		// Set settings reference for token limits configuration
		this.aiService.setSettings(this.settings);
		console.log('AI Assistant - Setting models after initialization:');
		console.log('  - Generation model:', this.settings.generationModel);
		console.log('  - Embedding model:', this.settings.embeddingModel);
		console.log('  - Thinking mode:', this.settings.enableThinking);
		console.log('  - Active provider:', this.settings.activeProvider);
		this.aiService.setGenerationModel(this.settings.generationModel);
		this.aiService.setEmbeddingModel(this.settings.embeddingModel);
		this.aiService.setThinkingMode(this.settings.enableThinking);

		// Set the vault path for the AI service
		const vaultPath = (this.app.vault.adapter as any).basePath;
		this.aiService.setNotesDirectory(vaultPath);

		// Register the AI Assistant view
		this.registerView(
			VIEW_TYPE_AI_ASSISTANT,
			(leaf) => new AIAssistantView(leaf, this)
		);

		// Add ribbon icon
		const ribbonIconEl = this.addRibbonIcon('brain', 'AI Markdown Assistant', (evt: MouseEvent) => {
			this.toggleView();
		});
		ribbonIconEl.addClass('ai-assistant-ribbon-class');

		// Add commands
		this.addCommand({
			id: 'toggle-ai-assistant',
			name: 'Toggle AI Assistant Sidebar',
			callback: () => {
				this.toggleView();
			}
		});

		this.addCommand({
			id: 'suggest-tags',
			name: 'Suggest Tags',
			callback: () => {
				this.suggestTags();
			}
		});

		this.addCommand({
			id: 'suggest-title',
			name: 'Suggest Title',
			callback: () => {
				this.suggestTitle();
			}
		});

		this.addCommand({
			id: 'summarize-content',
			name: 'Summarize Content',
			callback: () => {
				this.summarizeContent();
			}
		});

		this.addCommand({
			id: 'polish-content',
			name: 'Polish Content (Select Style)',
			callback: () => {
				new StyleSelectionModal(this.app, (style) => {
					this.polishContentWithStyle(style);
				}).open();
			}
		});

		// Add individual polish commands for quick access
		this.addCommand({
			id: 'polish-content-standard',
			name: 'Polish Content - Standard',
			callback: () => {
				this.polishContentWithStyle('standard');
			}
		});

		this.addCommand({
			id: 'polish-content-concise',
			name: 'Polish Content - Make Concise',
			callback: () => {
				this.polishContentWithStyle('concise');
			}
		});

		this.addCommand({
			id: 'polish-content-detailed',
			name: 'Polish Content - Make Detailed',
			callback: () => {
				this.polishContentWithStyle('detailed');
			}
		});

		this.addCommand({
			id: 'polish-content-technical',
			name: 'Polish Content - Make Technical',
			callback: () => {
				this.polishContentWithStyle('technical');
			}
		});

		this.addCommand({
			id: 'polish-content-casual',
			name: 'Polish Content - Make Casual',
			callback: () => {
				this.polishContentWithStyle('casual');
			}
		});

		this.addCommand({
			id: 'generate-note-template',
			name: 'Generate Note Template',
			callback: async () => {
				// Allow user to optionally provide context for the template
				const context = await this.showTextInputModal("Enter context or topic for the template (optional):");
				await this.generateNoteTemplate(context || '');
			}
		});

		this.addCommand({
			id: 'find-similar-notes',
			name: 'Find Similar Notes',
			callback: async () => {
				// Use sidebar approach by default
				const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_AI_ASSISTANT);
				if (leaves.length > 0) {
					const view = leaves[0].view as AIAssistantView;
					await this.findSimilarNotesWithSidebar(view);
				} else {
					// If sidebar is not open, open it first then use sidebar approach
					await this.activateView();
					// Wait a moment for the view to be created
					setTimeout(async () => {
						const newLeaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_AI_ASSISTANT);
						if (newLeaves.length > 0) {
							const view = newLeaves[0].view as AIAssistantView;
							await this.findSimilarNotesWithSidebar(view);
						}
					}, 100);
				}
			}
		});

		this.addCommand({
			id: 'test-ai-connection',
			name: 'Test AI Provider Connection',
			callback: async () => {
				const providerName = this.aiService.getActiveProvider()?.getDisplayName() || 'AI Provider';
				const notice = new Notice(`Testing ${providerName} connection...`, 0);
				
				try {
					const result = await this.aiService.testConnection();
					notice.hide();
					
					if (result.success) {
						new Notice(`✅ ${result.message}`, 5000);
						console.log('Connection test details:', result.details);
					} else {
						new Notice(`❌ Connection failed: ${result.message}`, 8000);
						console.error('Connection test failed:', result.details);
						
						// Show detailed error information
						if (result.details?.suggestions) {
							const suggestions = result.details.suggestions.join('\n• ');
							new Notice(`Suggestions:\n• ${suggestions}`, 10000);
						}
					}
				} catch (error) {
					notice.hide();
					new Notice(`❌ Connection test error: ${error.message}`, 8000);
					console.error('Connection test error:', error);
				}
			}
		});

		// Command to switch to edit mode for text selection
		this.addCommand({
			id: 'switch-to-edit-mode',
			name: 'Switch to Edit Mode (for text selection)',
			callback: async () => {
				const activeView = this.app.workspace.getActiveViewOfType(MarkdownView);
				if (activeView) {
					// Switch to source mode (edit mode)
					await activeView.setState({ mode: 'source' }, { history: false });
					new Notice('Switched to edit mode. You can now select text for AI operations.');
				} else {
					new Notice('No markdown file is currently active.');
				}
			}
		});

		this.addCommand({
			id: 'rebuild-embeddings-cache',
			name: 'Rebuild Embeddings Cache',
			callback: () => {
				this.rebuildEmbeddingsCache();
			}
		});

		this.addCommand({
			id: 'refresh-available-models',
			name: 'Refresh Available Models',
			callback: () => {
				this.refreshAvailableModelsCommand();
			}
		});

		this.addCommand({
			id: 'select-generation-model',
			name: 'Select Generation Model',
			callback: () => {
				this.selectGenerationModelCommand();
			}
		});

		this.addCommand({
			id: 'select-embedding-model',
			name: 'Select Embedding Model',
			callback: () => {
				this.selectEmbeddingModelCommand();
			}
		});

		this.addCommand({
			id: 'cancel-all-ai-requests',
			name: 'Cancel All AI Requests',
			callback: () => {
				this.cancelAllAIRequests();
			}
		});

		this.addCommand({
			id: 'open-ai-chat',
			name: 'Chat with AI',
			callback: () => {
				new AIChatModal(this.app, this).open();
			}
		});

		// Handle file modifications for auto-embedding updates
		if (this.settings.autoUpdateEmbeddings) {
			this.registerEvent(
				this.app.vault.on('modify', (file) => {
					if (file instanceof TFile && file.extension === 'md') {
						this.updateFileEmbedding(file);
					}
				})
			);
		}

		// Add settings tab
		this.addSettingTab(new AIMarkdownAssistantSettingTab(this.app, this));

		// Auto-refresh models on startup if none are cached or cache is old
		setTimeout(async () => {
			try {
				const models = await this.getAvailableModels();
				if (models.length > 0) {
					console.log(`AI Assistant: Found ${models.length} available models`);
				}
			} catch (error) {
				console.log('AI Assistant: Could not load models on startup:', error);
			}
		}, 2000); // Wait 2 seconds for Obsidian to fully load
	}

	onunload() {
		this.app.workspace.detachLeavesOfType(VIEW_TYPE_AI_ASSISTANT);
	}

	async loadSettings() {
		const loadedData = await this.loadData();
		this.settings = Object.assign({}, DEFAULT_SETTINGS, loadedData);
		
		// Migration: Ensure tokenLimits structure exists for existing installations
		if (!this.settings.tokenLimits) {
			this.settings.tokenLimits = DEFAULT_SETTINGS.tokenLimits;
		} else {
			// Ensure all tokenLimits properties exist
			this.settings.tokenLimits = Object.assign({}, DEFAULT_SETTINGS.tokenLimits, this.settings.tokenLimits);
		}
		
		// Migration: Ensure UI state properties exist
		if (this.settings.tokenLimitsCollapsed === undefined) {
			this.settings.tokenLimitsCollapsed = DEFAULT_SETTINGS.tokenLimitsCollapsed;
		}
		
		// Load text input buffer from settings
		AIMarkdownAssistantPlugin.textInputBuffer = this.settings.textInputBuffer || [];
		
		// Debug: Log what we loaded from data.json
		console.log('AI Assistant - Loaded settings from data.json:', loadedData);
		console.log('AI Assistant - Final merged settings:', this.settings);
		console.log('AI Assistant - Generation model from settings:', this.settings.generationModel);
		console.log('AI Assistant - Embedding model from settings:', this.settings.embeddingModel);
	}

	async saveSettings() {
		// Update settings with current buffer state
		this.settings.textInputBuffer = AIMarkdownAssistantPlugin.textInputBuffer;
		
		console.log('AI Assistant - Saving settings to data.json:', this.settings);
		await this.saveData(this.settings);
		// Update AI service when settings change
		if (this.aiService) {
			// Update provider settings
			this.aiService.updateProviderSettings(this.settings.providers);
			
			// Set active provider
			if (this.settings.activeProvider) {
				this.aiService.setActiveProvider(this.settings.activeProvider);
			}
			
			// Update settings reference for token limits
			this.aiService.setSettings(this.settings);
			console.log('AI Assistant - Setting generation model in AI service to:', this.settings.generationModel);
			console.log('AI Assistant - Setting embedding model in AI service to:', this.settings.embeddingModel);
			console.log('AI Assistant - Setting thinking mode in AI service to:', this.settings.enableThinking);
			this.aiService.setGenerationModel(this.settings.generationModel);
			this.aiService.setEmbeddingModel(this.settings.embeddingModel);
			this.aiService.setThinkingMode(this.settings.enableThinking);
		}
		// Update sidebar display when settings change
		this.updateSidebarModelDisplay();
	}

	/**
	 * Refresh available models from active AI provider
	 */
	async refreshAvailableModels(): Promise<string[]> {
		try {
			const models = await this.aiService.getAvailableModels();
			this.settings.availableModels = models;
			this.settings.lastModelRefresh = Date.now();
			await this.saveSettings();
			return models;
		} catch (error) {
			console.error('Error refreshing models:', error);
			new Notice(`Error refreshing models: ${error}`);
			return [];
		}
	}

	/**
	 * Get available models with automatic refresh if needed
	 */
	async getAvailableModels(forceRefresh: boolean = false): Promise<string[]> {
		const now = Date.now();
		const REFRESH_INTERVAL = 5 * 60 * 1000; // 5 minutes
		
		// Check if we need to refresh
		const needsRefresh = forceRefresh || 
			!this.settings.availableModels.length || 
			(now - this.settings.lastModelRefresh) > REFRESH_INTERVAL;

		if (needsRefresh) {
			return await this.refreshAvailableModels();
		}

		return this.settings.availableModels;
	}

	/**
	 * Get current active content from the editor/viewer
	 */
	async getCurrentContent(): Promise<{ content: string; editor: Editor | null; file: TFile | null; isSelection: boolean }> {
		// Additional debugging info
		const activeLeaf = this.app.workspace.activeLeaf;
		const activeFile = this.app.workspace.getActiveFile();
		
		// Method 1: Try to get active markdown view first (editor is open)
		try {
			let activeView = this.app.workspace.getActiveViewOfType(MarkdownView);
			
			// If no active markdown view (e.g., sidebar is active), find the best markdown view
			if (!activeView) {
				// Try activeLeaf first if it's markdown
				if (activeLeaf?.view?.getViewType() === 'markdown') {
					activeView = activeLeaf.view as MarkdownView;
				} else {
					// Find all markdown views and prefer one with an editor
					const allMarkdownLeaves = this.app.workspace.getLeavesOfType('markdown');
					for (const leaf of allMarkdownLeaves) {
						const view = leaf.view as MarkdownView;
						if (view?.editor && view.file) {
							activeView = view;
							console.log('Debug: Found markdown view with editor:', view.file.name);
							break;
						}
					}
					
					// If still no editor-enabled view, take any markdown view
					if (!activeView && allMarkdownLeaves.length > 0) {
						activeView = allMarkdownLeaves[0].view as MarkdownView;
						console.log('Debug: Using first available markdown view:', activeView.file?.name);
					}
				}
			}
			
			if (activeView?.editor && activeView.file) {
				const editor = activeView.editor;
				
				// Try multiple ways to get selection
				let selectedText = editor.getSelection();
				
				// Alternative method for getting selection
				if (!selectedText || selectedText.length === 0) {
					try {
						const from = editor.getCursor('from');
						const to = editor.getCursor('to');
						
						if (from.line !== to.line || from.ch !== to.ch) {
							selectedText = editor.getRange(from, to);
						}
					} catch (e) {
						// Silently handle cursor selection errors
					}
				}
				
				if (selectedText && selectedText.trim()) {
					return {
						content: selectedText.trim(),
						editor: editor,
						file: activeView.file,
						isSelection: true
					};
				}
				
				const fullContent = editor.getValue();
				if (fullContent.trim()) {
					return {
						content: fullContent.trim(),
						editor: editor,
						file: activeView.file,
						isSelection: false
					};
				}
			} else if (activeView && activeView.file && !activeView.editor) {
				// Preview mode - try to get content via file reading
				const content = await this.app.vault.read(activeView.file);
				if (content.trim()) {
					return {
						content: content.trim(),
						editor: null,
						file: activeView.file,
						isSelection: false
					};
				}
			}
		} catch (error) {
			console.error('Error getting MarkdownView:', error);
		}

		// Method 2: Try alternative approach - check all markdown leaves
		try {
			const markdownLeaves = this.app.workspace.getLeavesOfType('markdown');
			
			for (const leaf of markdownLeaves) {
				if (leaf.view instanceof MarkdownView && leaf.view.file) {
					const view = leaf.view;
					
					// Check if this is the active leaf
					if (leaf === this.app.workspace.activeLeaf) {
						if (view.editor) {
							const selectedText = view.editor.getSelection();
							
							if (selectedText && selectedText.trim()) {
								return {
									content: selectedText.trim(),
									editor: view.editor,
									file: view.file,
									isSelection: true
								};
							}
							
							const fullContent = view.editor.getValue();
							if (fullContent.trim()) {
								return {
									content: fullContent.trim(),
									editor: view.editor,
									file: view.file,
									isSelection: false
								};
							}
						} else {
							// No editor but we have the file - fall back to file content
							const content = await this.app.vault.cachedRead(view.file);
							if (content.trim()) {
								return {
									content: content.trim(),
									editor: null,
									file: view.file,
									isSelection: false
								};
							}
						}
					}
				}
			}
		} catch (error) {
			console.error('Error in alternative markdown leaf detection:', error);
		}

		// Method 3: Try to get any active file (reading mode or preview)
		try {
			const activeFile = this.app.workspace.getActiveFile();
			
			if (activeFile?.extension === 'md') {
				const content = await this.app.vault.cachedRead(activeFile);
				
				if (content.trim()) {
					return {
						content: content.trim(),
						editor: null,
						file: activeFile,
						isSelection: false
					};
				}
			}
		} catch (error) {
			console.error('Error reading active file:', error);
		}

		// Method 4: Try workspace active leaf with more thorough checking
		try {
			const activeLeaf = this.app.workspace.activeLeaf;
			
			if (activeLeaf?.view?.getViewType() === 'markdown') {
				const view = activeLeaf.view as MarkdownView;
				
				// Try multiple ways to get the editor
				let editor = view.editor;
				if (!editor && (view as any).sourceMode?.cmEditor) {
					editor = (view as any).sourceMode.cmEditor;
				}
				if (!editor && (view as any).editMode?.editor) {
					editor = (view as any).editMode.editor;
				}
				
				if (view.file && editor) {
					const selectedText = editor.getSelection();
					
					if (selectedText && selectedText.trim()) {
						return {
							content: selectedText.trim(),
							editor: editor,
							file: view.file,
							isSelection: true
						};
					}
					
					const fullContent = editor.getValue();
					if (fullContent.trim()) {
						return {
							content: fullContent.trim(),
							editor: editor,
							file: view.file,
							isSelection: false
						};
					}
				} else if (view.file) {
					// Fallback to file content
					const content = await this.app.vault.cachedRead(view.file);
					if (content.trim()) {
						return {
							content: content.trim(),
							editor: null,
							file: view.file,
							isSelection: false
						};
					}
				}
			}
		} catch (error) {
			console.error('Error getting content from leaf:', error);
		}

		return {
			content: '',
			editor: null,
			file: null,
			isSelection: false
		};
	}

	/**
	 * Get content with fallback options
	 */
	async getContentWithFallback(action: string): Promise<{ content: string; editor: Editor | null; source: string }> {
		// 1. Try active editor content first
		const current = await this.getCurrentContent();
		
		if (current.content) {
			const source = current.isSelection ? 'selection' : 'active_note';
			
			// Enhanced mode detection - find the markdown view that has content
			let targetView: MarkdownView | null = null;
			let currentMode = 'unknown';
			let isEditMode = false;
			
			// Method 1: Try active view first
			let activeView = this.app.workspace.getActiveViewOfType(MarkdownView);
			
			// Method 2: If no active markdown view (e.g., sidebar is active), find the markdown view with our content
			if (!activeView) {
				// Find all markdown views and check which one has our content/file
				const allLeaves = this.app.workspace.getLeavesOfType('markdown');
				console.log('Debug: No active markdown view, searching among', allLeaves.length, 'markdown leaves');
				
				for (const leaf of allLeaves) {
					const view = leaf.view as MarkdownView;
					if (view?.file === current.file) {
						targetView = view;
						console.log('Debug: Found target view via file match:', view.file?.name);
						break;
					}
				}
				
				// If still no match, try the most recently used markdown view
				if (!targetView && allLeaves.length > 0) {
					targetView = allLeaves[0].view as MarkdownView;
					console.log('Debug: Using first available markdown view as fallback:', targetView.file?.name);
				}
			} else {
				targetView = activeView;
				console.log('Debug: Using active markdown view:', targetView.file?.name);
			}
			
			
			if (targetView) {
				const mode = targetView.getMode();
				console.log('Debug: targetView.getMode() returned:', mode);
				console.log('Debug: targetView.currentMode:', (targetView as any).currentMode);
				console.log('Debug: has editor:', !!current.editor);
				console.log('Debug: targetView.getState():', targetView.getState());
				
				// Enhanced mode detection - check multiple indicators
				const isInSourceMode = mode === 'source' || 
									  (targetView as any).currentMode === 'source' ||
									  (targetView.getState() as any)?.mode === 'source';
				
				const hasWorkingEditor = current.editor !== null;
				
				if (isInSourceMode || (hasWorkingEditor && mode !== 'preview')) {
					currentMode = 'edit';
					isEditMode = true;
				} else {
					currentMode = 'preview';
					isEditMode = false;
				}
				
				console.log('Debug: Final determination - isEditMode:', isEditMode, 'currentMode:', currentMode);
			} else {
				// No markdown view found at all, use editor presence as fallback
				currentMode = current.editor ? 'edit' : 'preview';
				isEditMode = !!current.editor;
				console.log('Debug: No markdown view found at all, using editor presence fallback - isEditMode:', isEditMode);
				console.log('Debug: current.editor is:', current.editor);
				console.log('Debug: activeLeaf info:', this.app.workspace.activeLeaf?.view?.getViewType());
			}
			
			// Only show notices for important information, not routine content usage
			if (!isEditMode && !current.isSelection) {
				// In reading/preview mode without selection - this is important to know
				const message = `Note: In ${currentMode} mode. Text selection only works in edit mode.`;
				new Notice(message, 3000);
			}
			
			return {
				content: current.content,
				editor: current.editor as Editor | null,
				source: source
			};
		}

		// 2. Try clipboard content
		try {
			const clipboardText = await navigator.clipboard.readText();
			if (clipboardText.trim()) {
				return {
					content: clipboardText.trim(),
					editor: null as Editor | null,
					source: 'clipboard'
				};
			}
		} catch (error) {
			// Silently handle clipboard access errors (expected in some contexts)
		}

		// 3. Show input modal as last resort
		new Notice('No content found in active note or clipboard - showing input dialog');
		const inputContent = await this.showTextInputModal(`Enter text for ${action}`);
		if (inputContent.trim()) {
			return {
				content: inputContent.trim(),
				editor: null as Editor | null,
				source: 'manual_input'
			};
		}

		return {
			content: '',
			editor: null as Editor | null,
			source: 'none'
		};
	}

	async toggleView() {
		const { workspace } = this.app;
		const leaves = workspace.getLeavesOfType(VIEW_TYPE_AI_ASSISTANT);

		if (leaves.length > 0) {
			// AI Assistant view exists
			const leaf = leaves[0];
			const rightSplit = workspace.rightSplit;
			
			// Check if the right sidebar is collapsed
			if (rightSplit && rightSplit.collapsed) {
				// Sidebar is collapsed, expand it to show our view
				workspace.revealLeaf(leaf);
			} else {
				// Sidebar is open and our view exists, so close it
				// This provides consistent toggle behavior regardless of which tab is active
				leaf.detach();
			}
		} else {
			// AI Assistant view doesn't exist, create and activate it
			await this.activateView();
		}
	}

	async activateView() {
		const { workspace } = this.app;

		let leaf: WorkspaceLeaf | null = null;
		const leaves = workspace.getLeavesOfType(VIEW_TYPE_AI_ASSISTANT);

		if (leaves.length > 0) {
			// A leaf with our view already exists, use that
			leaf = leaves[0];
		} else {
			// Our view could not be found in the workspace, create a new leaf
			leaf = workspace.getRightLeaf(false);
			await leaf?.setViewState({ type: VIEW_TYPE_AI_ASSISTANT, active: true });
		}

		// "Reveal" the leaf in case it is in a collapsed sidebar
		if (leaf) {
			workspace.revealLeaf(leaf);
		}
	}

	async suggestTags(editor?: Editor) {
		try {
			const contentData = await this.getContentWithFallback('suggest tags');
			
			if (!contentData.content) {
				new Notice('No content available for tag suggestions');
				return;
			}

			// Create request ID and show streaming modal
			const requestId = 'suggestTags_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
			const streamingModal = new StreamingModal(
				this.app,
				"🏷️ Generating Tags",
				'tags',
				contentData.editor || editor,
				this,
				requestId
			);
			streamingModal.open();

			try {
				console.log(`Current AI service model: ${this.aiService.model}`);
				console.log(`Content preview: ${contentData.content.substring(0, 100)}...`);
				
				const tags = await this.aiService.suggestTagsStreaming(
					contentData.content, 
					requestId,
					(chunk: string, fullText: string) => {
						streamingModal.updateContent(chunk, fullText);
					}
				);
				
				streamingModal.markComplete();
				
				console.log(`Generated tags:`, tags);
				if (tags.length > 0) {
					new Notice('✅ Tags generated successfully!');
				} else {
					// Check if it was cancelled vs. no results
					if (this.aiService.isRequestActive(requestId)) {
						new Notice('❌ No tags suggested');
					}
				}
			} catch (error) {
				console.error('Error generating tags:', error);
				streamingModal.markError(`Failed to generate tags: ${error}`);
			}
		} catch (error) {
			console.error('Error in suggestTags method:', error);
			new Notice(`❌ Error in suggest tags: ${error}`);
		}
	}

	async suggestTitle(editor?: Editor) {
		const contentData = await this.getContentWithFallback('suggest title');
		if (!contentData.content) {
			new Notice('No content available for title suggestions');
			return;
		}

		// Create request ID and show streaming modal
		const requestId = 'suggestTitle_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
		const streamingModal = new StreamingModal(
			this.app,
			"💡 Generating Title",
			'title',
			contentData.editor || editor,
			this,
			requestId
		);
		streamingModal.open();

		try {
			const title = await this.aiService.suggestTitleStreaming(
				contentData.content, 
				requestId,
				(chunk: string, fullText: string) => {
					streamingModal.updateContent(chunk, fullText);
				}
			);
			
			streamingModal.markComplete();
			
			if (title) {
				new Notice('✅ Title generated successfully!');
			} else {
				// Check if it was cancelled vs. no results
				if (this.aiService.isRequestActive(requestId)) {
					new Notice('❌ No title suggested');
				}
			}
		} catch (error) {
			console.error('Error generating title:', error);
			streamingModal.markError(`Failed to generate title: ${error}`);
		}
	}

	async summarizeContent(editor?: Editor) {
		const contentData = await this.getContentWithFallback('summarize content');
		if (!contentData.content) {
			new Notice('No content available for summarization');
			return;
		}

		// Create request ID and show streaming modal
		const requestId = 'summarizeContent_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
		const streamingModal = new StreamingModal(
			this.app,
			"📋 Generating Summary",
			'summary',
			contentData.editor || editor,
			this,
			requestId
		);
		streamingModal.open();

		try {
			const summary = await this.aiService.summarizeContentStreaming(
				contentData.content, 
				requestId,
				(chunk: string, fullText: string) => {
					streamingModal.updateContent(chunk, fullText);
				}
			);
			
			streamingModal.markComplete();
			
			if (summary) {
				new Notice('✅ Summary generated successfully!');
			} else {
				// Check if it was cancelled vs. no results
				if (this.aiService.isRequestActive(requestId)) {
					new Notice('❌ No summary generated');
				}
			}
		} catch (error) {
			console.error('Error summarizing content:', error);
			streamingModal.markError(`Failed to generate summary: ${error}`);
		}
	}

	async polishContent(editor?: Editor) {
		// Use default style for backward compatibility
		await this.polishContentWithStyle('standard', editor);
	}

	async polishContentWithStyle(style: 'concise' | 'detailed' | 'technical' | 'casual' | 'standard' = 'standard', editor?: Editor) {
		const styleNames = {
			standard: 'Standard',
			concise: 'Concise',
			detailed: 'Detailed', 
			technical: 'Technical',
			casual: 'Casual'
		};
		
		const contentData = await this.getContentWithFallback('polish content');
		if (!contentData.content) {
			new Notice('No content available for polishing');
			return;
		}

		// Create request ID and show streaming modal
		const requestId = 'polishContent_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
		const streamingModal = new StreamingModal(
			this.app,
			`✨ Polishing Content (${styleNames[style]})`,
			'polish',
			contentData.editor || editor,
			this,
			requestId
		);
		streamingModal.open();

		try {
			const polished = await this.aiService.polishContentStreaming(
				contentData.content, 
				style, 
				requestId,
				(chunk: string, fullText: string) => {
					streamingModal.updateContent(chunk, fullText);
				}
			);
			
			streamingModal.markComplete();
			
			if (polished && polished !== contentData.content) {
				new Notice(`✅ Content polished successfully (${styleNames[style]} style)!`);
			} else {
				// Check if it was cancelled vs. no results
				if (this.aiService.isRequestActive(requestId)) {
					new Notice('❌ No improvements suggested');
				}
			}
		} catch (error) {
			console.error('Error polishing content:', error);
			streamingModal.markError(`Failed to polish content: ${error}`);
		}
	}

	async generateNoteTemplate(context?: string) {
		// Create request ID and show cancellable loading modal
		const requestId = 'generateNoteTemplate_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
		const loadingModal = new CancellableLoadingModal(
			this.app, 
			requestId, 
			this.aiService, 
			'📝 Generating note template using AI...',
			() => {
				new Notice('Note template generation cancelled');
			}
		);
		loadingModal.open();
		
		try {
			const template = await this.aiService.generateNoteTemplate(context || '', requestId);
			
			// Close loading modal
			loadingModal.close();
			
			if (template) {
				new Notice('✅ Note template generated successfully!');
				new SuggestionModal(this.app, 'Generated Note Template', template, 'template', null).open();
			} else {
				// Check if it was cancelled vs. no results
				if (this.aiService.isRequestActive(requestId)) {
					new Notice('❌ No template generated');
				}
			}
		} catch (error) {
			loadingModal.close();
			new Notice(`❌ Error generating template: ${error}`);
		}
	}

	async findSimilarNotesWithSidebar(sidebarView: AIAssistantView) {
		// Show progress notice immediately before any operations
		const loadingNotice = new Notice(`🔍 Searching for similar notes using AI embeddings...`, 0);
		
		try {
			const contentData = await this.getContentWithFallback('find similar notes');
			if (!contentData.content) {
				loadingNotice.hide();
				new Notice('No content available for similarity search');
				return;
			}
			
			const vaultPath = (this.app.vault.adapter as any).basePath;
			const activeFile = this.app.workspace.getActiveFile();
			// Convert relative path to absolute path to match the file paths in findSimilarNotes
			const currentFilePath = activeFile ? `${vaultPath}/${activeFile.path}` : null;
			
			const similarNotes = await this.aiService.findSimilarNotes(
				contentData.content,
				vaultPath,
				this.settings.maxSimilarNotes
			);
			
			// Hide loading notice
			loadingNotice.hide();
			
			// Display results in sidebar instead of modal
			sidebarView.displaySimilarNotesResults(similarNotes);
			
			if (similarNotes.length > 0) {
				new Notice(`✅ Found ${similarNotes.length} similar notes! Check the sidebar results.`);
			} else {
				new Notice('❌ No similar notes found');
			}
		} catch (error) {
			loadingNotice.hide();
			new Notice(`Error finding similar notes: ${error}`);
		}
	}

	async rebuildEmbeddingsCache() {
		try {
			// Show enhanced progress notice
			const progressNotice = new ProgressNotice('🔄 Starting embeddings cache rebuild...', 0);
			
			const vaultPath = (this.app.vault.adapter as any).basePath;
			
			// Update the AI service to support progress callbacks
			const success = await this.aiService.rebuildEmbeddingsCache(vaultPath, (processed: number, total: number, currentFile: string) => {
				// Update the progress notice
				progressNotice.updateProgress(processed, total, currentFile);
			});
			
			// Hide progress notice
			progressNotice.hide();
			
			if (success) {
				new Notice('✅ Embeddings cache rebuilt successfully!', 5000);
			} else {
				new Notice('⚠️ Cache rebuild completed with some errors. Check console for details.', 8000);
			}
		} catch (error) {
			new Notice(`❌ Error rebuilding cache: ${error}`, 8000);
		}
	}

	async updateFileEmbedding(file: TFile) {
		if (!this.settings.autoUpdateEmbeddings) return;
		
		try {
			const content = await this.app.vault.read(file);
			const vaultPath = (this.app.vault.adapter as any).basePath;
			const fullPath = `${vaultPath}/${file.path}`;
			await this.aiService.updateFileEmbedding(fullPath, content);
		} catch (error) {
			console.error('Error updating file embedding:', error);
		}
	}

	async refreshAvailableModelsCommand() {
		await this.refreshModelsWithFeedback();
	}

	/**
	 * Shared method for refreshing models with consistent feedback and UI updates
	 */
	async refreshModelsWithFeedback(): Promise<void> {
		try {
			new Notice('Refreshing available models...');
			const models = await this.refreshAvailableModels();
			if (models.length > 0) {
				new Notice(`Found ${models.length} available models`);
			} else {
				new Notice('No models found. Check AI provider connection.');
			}
			// Update any open sidebar
			this.updateSidebarModelDisplay();
		} catch (error) {
			new Notice(`Error refreshing models: ${error}`);
		}
	}

	/**
	 * Shared method for testing connection with consistent feedback
	 */
	async testConnectionWithFeedback(showNotice: boolean = true): Promise<boolean> {
		try {
			const result = await this.aiService.testConnection();
			if (showNotice) {
				const providerName = this.aiService.getActiveProvider()?.getDisplayName() || 'Unknown';
				new Notice(result.success ? 
					`Successfully connected to ${providerName}!` : 
					`Could not connect to ${providerName}. ${result.message}`
				);
			}
			return result.success;
		} catch (error) {
			if (showNotice) {
				new Notice(`Connection test failed: ${error}`);
			}
			return false;
		}
	}

	/**
	 * Cancel all active AI requests
	 */
	cancelAllAIRequests(): void {
		const cancelledCount = this.aiService.cancelAllRequests();
		
		if (cancelledCount > 0) {
			new Notice(`🚫 Cancelled ${cancelledCount} active AI request${cancelledCount > 1 ? 's' : ''}`);
		} else {
			new Notice('No active AI requests to cancel');
		}
	}

	async selectGenerationModelCommand() {
		try {
			const models = await this.aiService.getAvailableGenerationModels();
			if (models.length === 0) {
				new Notice('No models available. Refresh models first or check AI provider connection.');
				return;
			}
			
			new ModelSelectionModal(
				this.app, 
				models, 
				this.settings.generationModel,
				'Select Generation Model',
				'Choose a model for text generation tasks (tags, titles, summaries, etc.)',
				async (selectedModel: string) => {
					this.settings.generationModel = selectedModel;
					await this.saveSettings();
					// Update the AI service to use the new model
					this.aiService.setGenerationModel(selectedModel);
					new Notice(`Generation model set to: ${selectedModel}`);
					// Update sidebar if it's open
					this.updateSidebarModelDisplay();
				}
			).open();
		} catch (error) {
			new Notice(`Error selecting generation model: ${error}`);
		}
	}

	async selectEmbeddingModelCommand() {
		try {
			const models = await this.aiService.getAvailableEmbeddingModels();
			if (models.length === 0) {
				new Notice('No embedding models available. Refresh models first or check AI provider connection.');
				return;
			}
			
			new ModelSelectionModal(
				this.app, 
				models, 
				this.settings.embeddingModel,
				'Select Embedding Model',
				'Choose a model for creating embeddings (finding similar notes)',
				async (selectedModel: string) => {
					this.settings.embeddingModel = selectedModel;
					await this.saveSettings();
					// Update the AI service to use the new model
					this.aiService.setEmbeddingModel(selectedModel);
					new Notice(`Embedding model set to: ${selectedModel}. Note: This will require rebuilding the embeddings cache.`);
					// Update sidebar if it's open
					this.updateSidebarModelDisplay();
				}
			).open();
		} catch (error) {
			new Notice(`Error selecting embedding model: ${error}`);
		}
	}

	/**
	 * Update sidebar model display if the AI assistant view is open
	 */
	updateSidebarModelDisplay() {
		const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_AI_ASSISTANT);
		if (leaves.length > 0) {
			const view = leaves[0].view as AIAssistantView;
			if (view && view.updateModelLabels) {
				view.updateModelLabels();
			}
		}
	}

	async showTextInputModal(title: string): Promise<string> {
		return new Promise((resolve) => {
			new TextInputModal(this.app, title, (result) => {
				resolve(result);
			}, this).open();
		});
	}

	/**
	 * Save the text input buffer to settings
	 */
	async saveTextInputBuffer() {
		this.settings.textInputBuffer = AIMarkdownAssistantPlugin.textInputBuffer;
		await this.saveData(this.settings);
	}

	// Handle cases where no editor is active
	async handleNoActiveEditor(action: string) {
		// Try to get content from clipboard first
		const clipboardText = await navigator.clipboard.readText().catch(() => '');
		
		let content = '';
		
		if (clipboardText.trim()) {
			content = clipboardText;
		} else {
			// Show input modal if no clipboard content
			content = await this.showTextInputModal(`Enter text for ${action}`);
			if (!content.trim()) {
				new Notice(`No content provided for ${action}`);
				return;
			}
		}
		
		// Process the content
		if (content.trim()) {
			
			switch (action) {
				case 'suggest tags':
					try {
						new Notice('Generating tags from clipboard...');
						const tags = await this.aiService.suggestTags(content);
						if (tags.length > 0) {
							new SuggestionModal(this.app, 'Suggested Tags', tags.join(', '), 'tags-clipboard', null).open();
						} else {
							new Notice('No tags suggested');
						}
					} catch (error) {
						new Notice(`Error suggesting tags: ${error}`);
					}
					break;
					
				case 'suggest title':
					try {
						new Notice('Generating title from clipboard...');
						const title = await this.aiService.suggestTitle(content);
						if (title) {
							new SuggestionModal(this.app, 'Suggested Title', title, 'title-clipboard', null).open();
						} else {
							new Notice('No title suggested');
						}
					} catch (error) {
						new Notice(`Error suggesting title: ${error}`);
					}
					break;
					
				case 'summarize':
					try {
						new Notice('Generating summary from clipboard...');
						const summary = await this.aiService.summarizeContent(content);
						if (summary) {
							new SuggestionModal(this.app, 'Content Summary', summary, 'summary-clipboard', null).open();
						} else {
							new Notice('No summary generated');
						}
					} catch (error) {
						new Notice(`Error summarizing content: ${error}`);
					}
					break;
					
				case 'polish':
					try {
						new Notice('Polishing content from clipboard...');
						const polished = await this.aiService.polishContent(content);
						if (polished && polished !== content) {
							new SuggestionModal(this.app, 'Polished Content', polished, 'polish-clipboard', null).open();
						} else {
							new Notice('No improvements suggested');
						}
					} catch (error) {
						new Notice(`Error polishing content: ${error}`);
					}
					break;

				case 'find similar notes':
					try {
						// Get or create sidebar view
						const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_AI_ASSISTANT);
						let sidebarView: AIAssistantView;
						
						if (leaves.length > 0) {
							sidebarView = leaves[0].view as AIAssistantView;
						} else {
							// Activate the sidebar first
							await this.activateView();
							const newLeaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_AI_ASSISTANT);
							if (newLeaves.length > 0) {
								sidebarView = newLeaves[0].view as AIAssistantView;
							} else {
								new Notice('Could not open AI sidebar');
								return;
							}
						}
						
						new Notice('Finding similar notes...');
						const vaultPath = (this.app.vault.adapter as any).basePath;
						const similarNotes = await this.aiService.findSimilarNotes(
							content,
							vaultPath,
							this.settings.maxSimilarNotes
						);
						
						// Display results in sidebar
						sidebarView.displaySimilarNotesResults(similarNotes);
						
						if (similarNotes.length > 0) {
							new Notice(`✅ Found ${similarNotes.length} similar notes! Check the sidebar results.`);
						} else {
							new Notice('❌ No similar notes found');
						}
					} catch (error) {
						new Notice(`Error finding similar notes: ${error}`);
					}
					break;
			}
		} else {
			new Notice(`No active editor and no content in clipboard for ${action}`);
		}
	}
}

// AI Assistant Sidebar View
class AIAssistantView extends ItemView {
	plugin: AIMarkdownAssistantPlugin;
	currentModelsEl: HTMLElement | null = null;
	similarNotesContainer: HTMLElement | null = null;
	noResultsEl: HTMLElement | null = null;
	updateActiveRequestsStatus?: () => void;
	sectionStates: Record<string, boolean> = {
		analysis: true,
		discovery: true,
		results: true,
		input: true,
		cache: false,
		model: false,
		status: false
	};

	constructor(leaf: WorkspaceLeaf, plugin: AIMarkdownAssistantPlugin) {
		super(leaf);
		this.plugin = plugin;
	}

	createCollapsibleSection(container: HTMLElement, title: string, sectionKey: string) {
		const section = container.createEl("div", { cls: "ai-section" });
		const header = section.createEl("div", { cls: "ai-section-header" });
		header.createEl("h4", { text: title });
		
		const isExpanded = this.sectionStates[sectionKey];
		const toggle = header.createEl("span", { 
			cls: "ai-toggle", 
			text: isExpanded ? "−" : "+" 
		});
		
		const content = section.createEl("div", { cls: "ai-section-content" });
		content.style.display = isExpanded ? "block" : "none";
		
		// Make the entire header clickable for toggling
		const toggleFunction = () => {
			const isCollapsed = content.style.display === "none";
			content.style.display = isCollapsed ? "block" : "none";
			toggle.textContent = isCollapsed ? "−" : "+";
			this.sectionStates[sectionKey] = isCollapsed;
		};
		
		// Add click event to the entire header
		header.addEventListener("click", toggleFunction);
		// Add cursor pointer to indicate the header is clickable
		header.style.cursor = "pointer";
		
		return { section, content };
	}

	getViewType() {
		return VIEW_TYPE_AI_ASSISTANT;
	}

	getDisplayText() {
		return "AI Assistant";
	}

	getIcon() {
		return "brain";
	}

	async onOpen() {
		const container = this.containerEl.children[1] as HTMLElement;
		container.empty();
		container.createEl("h3", { text: "AI Markdown Assistant" });

		// Content Analysis section
		const analysisSection = this.createCollapsibleSection(container, "🎯 Content Analysis", "analysis");
		const analysisContent = analysisSection.content;

		// Add info about how to use
		const infoEl = analysisContent.createEl("p", { 
			cls: "ai-info",
			text: "💡 These features work with your active note, selected text, clipboard content, or manual input."
		});
		infoEl.style.fontSize = "12px";
		infoEl.style.color = "var(--text-muted)";
		infoEl.style.marginBottom = "10px";

		const suggestTagsBtn = analysisContent.createEl("button", { text: "Suggest Tags", cls: "ai-button" });
		
		// Prevent default behavior that clears selection
		suggestTagsBtn.addEventListener("mousedown", (e) => {
			e.preventDefault();
		});
		
		suggestTagsBtn.addEventListener("click", async (e) => {
			e.preventDefault();
			e.stopPropagation();
			
			// Show loading state
			const originalText = suggestTagsBtn.textContent;
			suggestTagsBtn.textContent = "🏷️ Generating...";
			suggestTagsBtn.disabled = true;
			
			try {
				// Use the same robust content capture method as the command palette
				await this.plugin.suggestTags();
			} finally {
				// Restore button state
				suggestTagsBtn.textContent = originalText;
				suggestTagsBtn.disabled = false;
			}
		});

		const suggestTitleBtn = analysisContent.createEl("button", { text: "Suggest Title", cls: "ai-button" });
		
		// Prevent default behavior that clears selection
		suggestTitleBtn.addEventListener("mousedown", (e: Event) => {
			e.preventDefault();
		});
		
		suggestTitleBtn.addEventListener("click", async (e: Event) => {
			e.preventDefault();
			e.stopPropagation();
			
			// Show loading state
			const originalText = suggestTitleBtn.textContent;
			suggestTitleBtn.textContent = "💡 Generating...";
			suggestTitleBtn.disabled = true;
			
			try {
				// Use the same robust content capture method as the command palette
				await this.plugin.suggestTitle();
			} finally {
				// Restore button state
				suggestTitleBtn.textContent = originalText;
				suggestTitleBtn.disabled = false;
			}
		});

		const summarizeBtn = analysisContent.createEl("button", { text: "Summarize Content", cls: "ai-button" });
		
		// Prevent default behavior that clears selection
		summarizeBtn.addEventListener("mousedown", (e: Event) => {
			e.preventDefault();
		});
		
		summarizeBtn.addEventListener("click", async (e: Event) => {
			e.preventDefault();
			e.stopPropagation();
			
			// Show loading state
			const originalText = summarizeBtn.textContent;
			summarizeBtn.textContent = "📋 Summarizing...";
			summarizeBtn.disabled = true;
			
			try {
				// Use the same robust content capture method as the command palette
				await this.plugin.summarizeContent();
			} finally {
				// Restore button state
				summarizeBtn.textContent = originalText;
				summarizeBtn.disabled = false;
			}
		});

		const polishBtn = analysisContent.createEl("button", { text: "Polish Content", cls: "ai-button" });
		
		// Prevent default behavior that clears selection
		polishBtn.addEventListener("mousedown", (e: Event) => {
			e.preventDefault();
		});
		
		polishBtn.addEventListener("click", async (e: Event) => {
			e.preventDefault();
			e.stopPropagation();
			
			// Show style selection modal instead of directly polishing
			new StyleSelectionModal(this.plugin.app, async (style) => {
				// Show loading state
				const originalText = polishBtn.textContent;
				polishBtn.textContent = "✨ Polishing...";
				polishBtn.disabled = true;
				
				try {
					// Use the same robust content capture method as the command palette
					await this.plugin.polishContentWithStyle(style);
				} finally {
					// Restore button state
					polishBtn.textContent = originalText;
					polishBtn.disabled = false;
				}
			}).open();
		});

		const templateBtn = analysisContent.createEl("button", { text: "Generate Template", cls: "ai-button" });
		
		// Prevent default behavior that clears selection
		templateBtn.addEventListener("mousedown", (e: Event) => {
			e.preventDefault();
		});
		
		templateBtn.addEventListener("click", async (e: Event) => {
			e.preventDefault();
			e.stopPropagation();
			
			// Show loading state
			const originalText = templateBtn.textContent;
			templateBtn.textContent = "📝 Generating...";
			templateBtn.disabled = true;
			
			try {
				// Ask for optional context
				const context = await this.plugin.showTextInputModal("Enter context or topic for the template (optional):");
				await this.plugin.generateNoteTemplate(context || '');
			} finally {
				// Restore button state
				templateBtn.textContent = originalText;
				templateBtn.disabled = false;
			}
		});

		// Smart Discovery section
		const discoverySection = this.createCollapsibleSection(container, "🔍 Smart Discovery", "discovery");
		const discoveryContent = discoverySection.content;

		const similarNotesBtn = discoveryContent.createEl("button", { text: "Find Similar Notes", cls: "ai-button" });
		
		// Prevent default behavior that clears selection
		similarNotesBtn.addEventListener("mousedown", (e: Event) => {
			e.preventDefault();
		});
		
		similarNotesBtn.addEventListener("click", async (e: Event) => {
			e.preventDefault();
			e.stopPropagation();
			
			// Show loading state
			const originalText = similarNotesBtn.textContent;
			similarNotesBtn.textContent = "🔍 Searching...";
			similarNotesBtn.disabled = true;
			
			try {
				// Always use the sidebar approach for buffered results
				await this.plugin.findSimilarNotesWithSidebar(this);
			} finally {
				// Restore button state
				similarNotesBtn.textContent = originalText;
				similarNotesBtn.disabled = false;
			}
		});



		// Similar Notes Results - integrated directly into Smart Discovery section
		// Store reference to results container for updates (use discoveryContent directly)
		this.similarNotesContainer = discoveryContent;
		
		// Add initial info text when no results (will be replaced when results are found)
		this.noResultsEl = discoveryContent.createEl("p", { 
			cls: "ai-info",
			text: "",
			attr: { style: "margin-top: 10px;" }
		});

		// Text Input section for manual content entry
		const inputSection = this.createCollapsibleSection(container, "✏️ Text Input", "input");
		const inputContent = inputSection.content;
		
		const inputBtn = inputContent.createEl("button", { text: "Enter Text for Analysis", cls: "ai-button" });
		inputBtn.addEventListener("click", async () => {
			const content = await this.plugin.showTextInputModal("Enter text for AI analysis");
			if (content.trim()) {
				// Show options for what to do with the entered text
				new TextAnalysisModal(this.app, content, this.plugin).open();
			}
		});

		const chatBtn = inputContent.createEl("button", { text: "Chat with AI", cls: "ai-button" });
		chatBtn.addEventListener("click", () => {
			new AIChatModal(this.app, this.plugin).open();
		});

		// Cache Management section
		const cacheSection = this.createCollapsibleSection(container, "⚙️ Cache Management", "cache");
		const cacheContent = cacheSection.content;

		const rebuildCacheBtn = cacheContent.createEl("button", { text: "Rebuild Embeddings Cache", cls: "ai-button" });
		rebuildCacheBtn.addEventListener("click", async () => {
			// Show loading state
			const originalText = rebuildCacheBtn.textContent;
			rebuildCacheBtn.textContent = "🔄 Rebuilding...";
			rebuildCacheBtn.disabled = true;
			
			try {
				await this.plugin.rebuildEmbeddingsCache();
			} finally {
				// Restore button state
				rebuildCacheBtn.textContent = originalText;
				rebuildCacheBtn.disabled = false;
			}
		});

		// Model Management section
		const modelSection = this.createCollapsibleSection(container, "🤖 Model Management", "model");
		const modelContent = modelSection.content;

		// Current models display
		const currentModelsEl = modelContent.createEl("div", { cls: "current-models" });
		this.currentModelsEl = currentModelsEl; // Store reference for updates
		
		this.updateModelLabels();

		const refreshModelsBtn = modelContent.createEl("button", { text: "Refresh Models", cls: "ai-button" });
		refreshModelsBtn.addEventListener("click", async () => {
			refreshModelsBtn.textContent = "Refreshing...";
			refreshModelsBtn.disabled = true;
			try {
				await this.plugin.refreshModelsWithFeedback();
				// Update the local model display
				this.updateModelLabels();
			} catch (error) {
				new Notice(`Error refreshing models: ${error}`);
			} finally {
				refreshModelsBtn.textContent = "Refresh Models";
				refreshModelsBtn.disabled = false;
			}
		});

		const selectGenModelBtn = modelContent.createEl("button", { text: "Select Generation Model", cls: "ai-button" });
		selectGenModelBtn.addEventListener("click", () => {
			this.plugin.selectGenerationModelCommand();
		});

		const selectEmbModelBtn = modelContent.createEl("button", { text: "Select Embedding Model", cls: "ai-button" });
		selectEmbModelBtn.addEventListener("click", () => {
			this.plugin.selectEmbeddingModelCommand();
		});

		// Connection Status
		const statusSection = this.createCollapsibleSection(container, "📡 Connection Status", "status");
		const statusContent = statusSection.content;

		const testConnectionBtn = statusContent.createEl("button", { text: "Test AI Connection", cls: "ai-button" });
		const statusEl = statusContent.createEl("div", { cls: "connection-status" });

		// Add cancel all requests button
		const cancelAllBtn = statusContent.createEl("button", { 
			text: "Cancel All AI Requests", 
			cls: "ai-button ai-button-warning" 
		});
		const activeRequestsEl = statusContent.createEl("div", { cls: "active-requests-status" });

		testConnectionBtn.addEventListener("click", async () => {
			// Show immediate feedback and update status element
			const isAvailable = await this.plugin.testConnectionWithFeedback(true); // Show notice for immediate feedback
			const providerName = this.plugin.aiService.getActiveProvider()?.getDisplayName() || 'AI Provider';
			statusEl.setText(isAvailable ? `✅ ${providerName} is available` : `❌ ${providerName} is not available`);
			statusEl.className = isAvailable ? "status-success" : "status-error";
		});

		cancelAllBtn.addEventListener("click", () => {
			this.plugin.cancelAllAIRequests();
			this.updateActiveRequestsStatus();
		});

		// Function to update active requests status
		const updateActiveRequestsStatus = () => {
			const activeCount = this.plugin.aiService.getActiveRequestCount();
			if (activeCount > 0) {
				activeRequestsEl.setText(`🔄 ${activeCount} active request${activeCount > 1 ? 's' : ''}`);
				activeRequestsEl.className = "status-active";
				cancelAllBtn.style.display = "block";
			} else {
				activeRequestsEl.setText("✅ No active requests");
				activeRequestsEl.className = "status-idle";
				cancelAllBtn.style.display = "none";
			}
		};

		// Store reference to update function
		this.updateActiveRequestsStatus = updateActiveRequestsStatus;

		// Update active requests status periodically
		const statusInterval = setInterval(() => {
			updateActiveRequestsStatus();
		}, 1000);

		// Clean up interval when view is destroyed
		this.register(() => clearInterval(statusInterval));

		// Initial connection test
		setTimeout(async () => {
			const isAvailable = await this.plugin.testConnectionWithFeedback(false);
			const providerName = this.plugin.aiService.getActiveProvider()?.getDisplayName() || 'AI Provider';
			statusEl.setText(isAvailable ? `✅ Connected to ${providerName}` : `❌ Cannot connect to ${providerName}`);
			statusEl.className = isAvailable ? "status-success" : "status-error";
			updateActiveRequestsStatus(); // Initial status update
		}, 1000);
	}

	refreshDisplay() {
		// Re-render the sidebar content to update model labels
		this.onOpen();
	}

	updateModelDisplay() {
		// Update just the model labels efficiently
		this.updateModelLabels();
	}

	updateModelLabels() {
		if (!this.currentModelsEl) return;
		
		// Clear existing content
		this.currentModelsEl.empty();
		
		// Recreate the model info lines
		const genModelEl = this.currentModelsEl.createEl("div", { cls: "model-info-line" });
		genModelEl.createEl("span", { text: "Generation: ", cls: "model-label" });
		genModelEl.createEl("span", { text: this.plugin.settings.generationModel, cls: "model-name" });

		const embModelEl = this.currentModelsEl.createEl("div", { cls: "model-info-line" });
		embModelEl.createEl("span", { text: "Embedding: ", cls: "model-label" });
		embModelEl.createEl("span", { text: this.plugin.settings.embeddingModel, cls: "model-name" });

		// Show model count if available
		if (this.plugin.settings.availableModels.length > 0) {
			const modelCountEl = this.currentModelsEl.createEl("div", { cls: "model-info-line" });
			modelCountEl.createEl("span", { text: "Available: ", cls: "model-label" });
			modelCountEl.createEl("span", { 
				text: `${this.plugin.settings.availableModels.length} models`, 
				cls: "model-name" 
			});
		}
	}

	// Method to display similar notes results in the sidebar
	displaySimilarNotesResults(similarNotes: SimilarNote[]) {
		if (!this.similarNotesContainer) return;

		// Remove any existing results elements, but keep the buttons
		const existingResults = this.similarNotesContainer.querySelectorAll('.results-header, .similar-notes-results-container, .ai-info[style*="margin-top"]');
		existingResults.forEach(el => el.remove());

		if (similarNotes.length > 0) {
			// Add header with timestamp and controls
			const headerEl = this.similarNotesContainer.createEl("div", { 
				cls: "results-header",
				attr: { style: "margin-top: 15px;" }
			});
			const timestamp = new Date().toLocaleTimeString();
			headerEl.createEl("p", { 
				cls: "ai-info",
				text: `Found ${similarNotes.length} similar notes (${timestamp}):`
			});

			// Add a clear results button at the top
			const clearBtn = headerEl.createEl("button", { 
				text: "Clear Results", 
				cls: "ai-button ai-button-small",
				attr: { style: "margin-left: 10px; padding: 2px 8px; font-size: 11px;" }
			});
			clearBtn.addEventListener("click", () => {
				this.clearSimilarNotesResults();
			});

			// Create results container WITHOUT scrollbars - let it expand naturally
			const resultsContainer = this.similarNotesContainer.createEl("div", { 
				cls: "similar-notes-results-container",
				attr: { 
					style: "border: 1px solid var(--background-modifier-border); border-radius: 4px; margin-top: 5px;" 
				}
			});

			// Add each similar note as a clickable item
			similarNotes.forEach((note, index) => {
				const noteEl = resultsContainer.createEl("div", { 
					cls: "similar-note-item",
					attr: { style: "padding: 8px; border-bottom: 1px solid var(--background-modifier-border); cursor: pointer; transition: background-color 0.2s;" }
				});
				
				// Add hover effect
				noteEl.addEventListener("mouseenter", () => {
					noteEl.style.backgroundColor = "var(--background-modifier-hover)";
				});
				noteEl.addEventListener("mouseleave", () => {
					noteEl.style.backgroundColor = "";
				});
				
				const similarity = Math.round(note.similarity * 100);
				
				// Create a more structured layout
				const titleEl = noteEl.createEl("div", { 
					cls: "note-name", 
					text: note.name,
					attr: { style: "font-weight: 500; margin-bottom: 2px;" }
				});
				
				const pathEl = noteEl.createEl("div", { 
					cls: "note-path", 
					text: note.relative_path,
					attr: { style: "font-size: 11px; color: var(--text-muted); margin-bottom: 2px;" }
				});
				
				const similarityEl = noteEl.createEl("div", { 
					cls: "note-similarity", 
					text: `${similarity}% similar`,
					attr: { style: "font-size: 11px; color: var(--text-accent); font-weight: 500;" }
				});

				noteEl.addEventListener("click", async () => {
					// Visual feedback for the clicked item
					noteEl.style.backgroundColor = "var(--interactive-accent)";
					noteEl.style.color = "var(--text-on-accent)";
					
					try {
						// Normalize path separators for Obsidian (always use forward slashes)
						const normalizedPath = note.relative_path.replace(/\\/g, '/');
						
						// Open the note without closing the sidebar - results remain buffered!
						const file = this.app.vault.getAbstractFileByPath(normalizedPath);
						
						if (file && file instanceof TFile) {
							// Use openFile method which is reliable for subdirectories
							await this.app.workspace.getLeaf().openFile(file);
							
							// Show a brief success notice
							new Notice(`📄 Opened: ${note.name}`, 2000);
							
							// Reset the visual feedback after a short delay
							setTimeout(() => {
								noteEl.style.backgroundColor = "";
								noteEl.style.color = "";
							}, 500);
						} else {
							throw new Error(`File not found: ${note.relative_path}`);
						}
					} catch (error) {
						// Reset visual feedback immediately on error
						noteEl.style.backgroundColor = "";
						noteEl.style.color = "";
						console.error('Error opening similar note:', error);
						new Notice(`❌ Could not open file: ${note.name}`);
					}
				});
				
				// Remove bottom border from last item
				if (index === similarNotes.length - 1) {
					noteEl.style.borderBottom = "none";
				}
			});

			// Add usage tip
			const tipEl = this.similarNotesContainer.createEl("p", { 
				cls: "ai-info",
				text: "💡 Tip: Results stay visible when you click on notes - no need to search again!",
				attr: { style: "font-size: 11px; margin-top: 5px; color: var(--text-muted); font-style: italic;" }
			});

		} else {
			// Show no results message
			this.similarNotesContainer.createEl("p", { 
				cls: "ai-info",
				text: "No similar notes found. Try with different content or check if there are other markdown files in the folder.",
				attr: { style: "margin-top: 15px;" }
			});
		}
	}

	// Method to clear similar notes results
	clearSimilarNotesResults() {
		if (!this.similarNotesContainer) return;

		// Only remove the results elements, not the buttons!
		const existingResults = this.similarNotesContainer.querySelectorAll('.results-header, .similar-notes-results-container, .ai-info[style*="margin-top"]');
		existingResults.forEach(el => el.remove());

		// Add back the cleared message
		this.similarNotesContainer.createEl("p", { 
			cls: "ai-info",
			text: "Results cleared. Use 'Find Similar Notes' to search again.",
			attr: { style: "margin-top: 10px;" }
		});
	}

	async onClose() {
		// Nothing to clean up.
	}
}

// Modal for showing cancellable loading progress
class CancellableLoadingModal extends Modal {
	private requestId: string;
	private aiService: AIService;
	private onCancel?: () => void;
	private statusEl: HTMLElement;
	private message: string;

	constructor(app: App, requestId: string, aiService: AIService, message: string, onCancel?: () => void) {
		super(app);
		this.requestId = requestId;
		this.aiService = aiService;
		this.onCancel = onCancel;
		this.message = message;
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.createEl("h2", { text: "AI Processing" });

		this.statusEl = contentEl.createEl("div", { cls: "ai-loading-status" });
		this.statusEl.createEl("div", { text: this.message, cls: "ai-loading-message" });
		
		// Add loading animation
		const loadingEl = this.statusEl.createEl("div", { cls: "ai-loading-spinner" });
		loadingEl.innerHTML = "⏳ Processing...";

		const buttonContainer = contentEl.createEl("div", { cls: "ai-modal-buttons" });

		const cancelBtn = buttonContainer.createEl("button", { text: "Cancel", cls: "mod-warning" });
		cancelBtn.addEventListener("click", () => {
			console.log(`Cancelling request: ${this.requestId}`);
			
			// Immediately update UI to show cancellation is in progress
			this.statusEl.innerHTML = "🚫 Cancelling request... (may complete shortly due to system limitations)";
			cancelBtn.disabled = true;
			cancelBtn.textContent = "Cancelling...";
			
			// Request cancellation
			const cancelled = this.aiService.cancelRequest(this.requestId);
			if (cancelled) {
				new Notice("Cancellation requested - request may complete shortly");
				if (this.onCancel) {
					this.onCancel();
				}
				// Close after showing cancellation message
				setTimeout(() => this.close(), 2000);
			} else {
				new Notice("Request could not be cancelled (may have already completed)");
				// Restore UI if cancellation failed
				this.statusEl.innerHTML = "⏳ Processing...";
				cancelBtn.disabled = false;
				cancelBtn.textContent = "Cancel";
			}
		});

		// Auto-close when request completes (check periodically)
		const checkCompletion = () => {
			if (!this.aiService.isRequestActive(this.requestId)) {
				this.close();
			} else {
				setTimeout(checkCompletion, 500);
			}
		};
		setTimeout(checkCompletion, 500);
	}

	onClose() {
		// Cancel the request if it's still active
		if (this.aiService.isRequestActive(this.requestId)) {
			console.log(`Auto-cancelling request on modal close: ${this.requestId}`);
			this.aiService.cancelRequest(this.requestId);
			if (this.onCancel) {
				this.onCancel();
			}
		}
		
		const { contentEl } = this;
		contentEl.empty();
	}

	updateStatus(message: string) {
		if (this.statusEl) {
			this.statusEl.querySelector('.ai-loading-message')?.setText(message);
		}
	}
}

// Modal for showing suggestions
class SuggestionModal extends Modal {
	suggestion: string;
	title: string;
	type: string;
	editor: Editor | null;

	constructor(app: App, title: string, suggestion: string, type: string, editor: Editor | null) {
		super(app);
		this.title = title;
		this.suggestion = suggestion;
		this.type = type;
		this.editor = editor;
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.createEl("h2", { text: this.title });

		const suggestionEl = contentEl.createEl("div", { cls: "ai-suggestion" });
		suggestionEl.createEl("pre", { text: this.suggestion });

		const buttonContainer = contentEl.createEl("div", { cls: "ai-modal-buttons" });

		const copyBtn = buttonContainer.createEl("button", { text: "Copy to Clipboard", cls: "mod-cta" });
		copyBtn.addEventListener("click", () => {
			navigator.clipboard.writeText(this.suggestion);
			new Notice("Copied to clipboard");
			this.close();
		});

		if (this.editor) {
			if (this.type === 'tags') {
				const appendBtn = buttonContainer.createEl("button", { text: "Append Tags", cls: "mod-cta" });
				appendBtn.addEventListener("click", () => {
					const currentContent = this.editor!.getValue();
					const tags = this.suggestion.split(', ').map(tag => `#${tag}`).join(' ');
					this.editor!.setValue(currentContent + '\n\n' + tags);
					new Notice("Tags appended");
					this.close();
				});
			} else if (this.type === 'polish') {
				const replaceBtn = buttonContainer.createEl("button", { text: "Replace Content", cls: "mod-cta" });
				replaceBtn.addEventListener("click", () => {
					const selection = this.editor!.getSelection();
					if (selection) {
						this.editor!.replaceSelection(this.suggestion);
					} else {
						this.editor!.setValue(this.suggestion);
					}
					new Notice("Content replaced");
					this.close();
				});

				const insertBtn = buttonContainer.createEl("button", { text: "Insert Below", cls: "mod-cta" });
				insertBtn.addEventListener("click", () => {
					const currentContent = this.editor!.getValue();
					this.editor!.setValue(currentContent + '\n\n' + this.suggestion);
					new Notice("Content inserted");
					this.close();
				});
			} else if (this.type === 'template') {
				const insertBtn = buttonContainer.createEl("button", { text: "Insert at Cursor", cls: "mod-cta" });
				insertBtn.addEventListener("click", () => {
					this.editor!.replaceSelection(this.suggestion);
					new Notice("Template inserted");
					this.close();
				});
			} else {
				const insertBtn = buttonContainer.createEl("button", { text: "Insert at Cursor", cls: "mod-cta" });
				insertBtn.addEventListener("click", () => {
					this.editor!.replaceSelection(this.suggestion);
					new Notice("Content inserted");
					this.close();
				});
			}
		}

		// For templates, always show the option to create a new note
		if (this.type === 'template' || this.type === 'template-input') {
			const newNoteBtn = buttonContainer.createEl("button", { text: "Create New Note", cls: "mod-cta" });
			newNoteBtn.addEventListener("click", async () => {
				try {
					// Create a new note with the template content
					const newFile = await this.app.vault.create(`Untitled-${Date.now()}.md`, this.suggestion);
					await this.app.workspace.getLeaf().openFile(newFile);
					new Notice("New note created with template");
				} catch (error) {
					new Notice(`Error creating new note: ${error}`);
				}
				this.close();
			});
		}

		const closeBtn = buttonContainer.createEl("button", { text: "Close" });
		closeBtn.addEventListener("click", () => this.close());
	}

	onClose() {
		const { contentEl } = this;
		contentEl.empty();
	}
}

// Modal for text input
class TextInputModal extends Modal {
	title: string;
	onSubmit: (result: string) => void;
	result: string = '';
	plugin: AIMarkdownAssistantPlugin;
	static readonly MAX_BUFFER_SIZE = 10; // Maximum number of buffered texts

	constructor(app: App, title: string, onSubmit: (result: string) => void, plugin?: AIMarkdownAssistantPlugin) {
		super(app);
		this.title = title;
		this.onSubmit = onSubmit;
		this.plugin = plugin || (app as any).plugins?.plugins?.['ai-markdown-assistant'];
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.createEl("h2", { text: this.title });

		// Show buffer section if there are previous entries
		if (AIMarkdownAssistantPlugin.textInputBuffer.length > 0) {
			const bufferSection = contentEl.createEl("div", { cls: "text-buffer-section" });
			bufferSection.createEl("h4", { text: "📝 Previously Used Text:" });
			bufferSection.style.marginBottom = "15px";

			const bufferList = bufferSection.createEl("div", { cls: "buffer-list" });
			bufferList.style.maxHeight = "150px";
			bufferList.style.overflowY = "auto";
			bufferList.style.border = "1px solid var(--background-modifier-border)";
			bufferList.style.borderRadius = "4px";
			bufferList.style.marginBottom = "10px";

			AIMarkdownAssistantPlugin.textInputBuffer.forEach((bufferedText, index) => {
				const bufferItem = bufferList.createEl("div", { cls: "buffer-item" });
				bufferItem.style.padding = "8px";
				bufferItem.style.borderBottom = "1px solid var(--background-modifier-border-hover)";
				bufferItem.style.cursor = "pointer";
				bufferItem.style.transition = "background-color 0.2s";

				const preview = bufferedText.length > 80 ? 
					bufferedText.substring(0, 80) + "..." : 
					bufferedText;
				
				bufferItem.createEl("div", { 
					text: preview,
					cls: "buffer-preview"
				});
				const metaEl = bufferItem.createEl("div", { 
					text: `${bufferedText.length} characters`,
					cls: "buffer-meta"
				});
				metaEl.style.fontSize = "0.8em";
				metaEl.style.color = "var(--text-muted)";

				bufferItem.addEventListener("click", () => {
					this.result = bufferedText;
					const inputEl = contentEl.querySelector(".text-input-area") as HTMLTextAreaElement;
					if (inputEl) {
						inputEl.value = bufferedText;
						inputEl.focus();
						inputEl.setSelectionRange(bufferedText.length, bufferedText.length);
					}
				});

				bufferItem.addEventListener("mouseenter", () => {
					bufferItem.style.backgroundColor = "var(--background-modifier-hover)";
				});

				bufferItem.addEventListener("mouseleave", () => {
					bufferItem.style.backgroundColor = "";
				});
			});

			// Add clear buffer button
			const clearBufferBtn = bufferSection.createEl("button", { 
				text: "Clear History", 
				cls: "ai-button-small" 
			});
			clearBufferBtn.style.fontSize = "0.8em";
			clearBufferBtn.style.padding = "4px 8px";
			clearBufferBtn.addEventListener("click", async () => {
				AIMarkdownAssistantPlugin.textInputBuffer = [];
				// Save buffer to settings
				if (this.plugin) {
					await this.plugin.saveTextInputBuffer();
				}
				new Notice("Text input history cleared");
				this.close();
				// Reopen the modal to refresh the display
				new TextInputModal(this.app, this.title, this.onSubmit, this.plugin).open();
			});
		}

		const inputEl = contentEl.createEl("textarea", { 
			attr: { 
				rows: "10",
				cols: "50",
				placeholder: "Enter your text here..." 
			},
			cls: "text-input-area"
		});
		
		inputEl.style.width = "100%";
		inputEl.style.minHeight = "200px";
		inputEl.style.marginBottom = "15px";

		inputEl.addEventListener('input', (e) => {
			this.result = (e.target as HTMLTextAreaElement).value;
		});

		const buttonContainer = contentEl.createEl("div", { cls: "ai-modal-buttons" });

		const submitBtn = buttonContainer.createEl("button", { text: "Submit", cls: "mod-cta" });
		submitBtn.addEventListener("click", async () => {
			// Save to buffer if text is not empty and not already in buffer
			if (this.result.trim() && !AIMarkdownAssistantPlugin.textInputBuffer.includes(this.result.trim())) {
				AIMarkdownAssistantPlugin.textInputBuffer.unshift(this.result.trim());
				// Keep only the most recent entries
				if (AIMarkdownAssistantPlugin.textInputBuffer.length > TextInputModal.MAX_BUFFER_SIZE) {
					AIMarkdownAssistantPlugin.textInputBuffer = AIMarkdownAssistantPlugin.textInputBuffer.slice(0, TextInputModal.MAX_BUFFER_SIZE);
				}
				// Save buffer to settings
				if (this.plugin) {
					await this.plugin.saveTextInputBuffer();
				}
			}
			this.onSubmit(this.result);
			this.close();
		});

		const cancelBtn = buttonContainer.createEl("button", { text: "Cancel" });
		cancelBtn.addEventListener("click", () => {
			this.onSubmit('');
			this.close();
		});

		// Focus the input
		inputEl.focus();

		// Handle Enter key (Ctrl+Enter to submit)
		inputEl.addEventListener('keydown', async (e) => {
			if (e.ctrlKey && e.key === 'Enter') {
				// Save to buffer if text is not empty and not already in buffer
				if (this.result.trim() && !AIMarkdownAssistantPlugin.textInputBuffer.includes(this.result.trim())) {
					AIMarkdownAssistantPlugin.textInputBuffer.unshift(this.result.trim());
					// Keep only the most recent entries
					if (AIMarkdownAssistantPlugin.textInputBuffer.length > TextInputModal.MAX_BUFFER_SIZE) {
						AIMarkdownAssistantPlugin.textInputBuffer = AIMarkdownAssistantPlugin.textInputBuffer.slice(0, TextInputModal.MAX_BUFFER_SIZE);
					}
					// Save buffer to settings
					if (this.plugin) {
						await this.plugin.saveTextInputBuffer();
					}
				}
				this.onSubmit(this.result);
				this.close();
			}
		});
	}

	onClose() {
		const { contentEl } = this;
		contentEl.empty();
	}
}

// Streaming Modal for real-time AI responses
class StreamingModal extends Modal {
	title: string;
	type: string;
	editor: Editor | null;
	plugin: AIMarkdownAssistantPlugin;
	private contentArea: HTMLElement;
	private fullText: string = '';
	private statusEl: HTMLElement;
	private buttonContainer: HTMLElement;
	private cancelButton: HTMLElement;
	private copyButton: HTMLElement;
	private insertButton: HTMLElement;
	private isComplete: boolean = false;
	private requestId: string;
	private abortController: AbortController;

	constructor(app: App, title: string, type: string, editor: Editor | null, plugin: AIMarkdownAssistantPlugin, requestId: string) {
		super(app);
		this.title = title;
		this.type = type;
		this.editor = editor;
		this.plugin = plugin;
		this.requestId = requestId;
		this.abortController = new AbortController();
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.addClass('ai-streaming-modal');
		
		// Header
		const headerEl = contentEl.createEl("div", { cls: "ai-streaming-header" });
		headerEl.createEl("h2", { text: this.title });
		
		// Status indicator
		this.statusEl = headerEl.createEl("div", { 
			cls: "ai-streaming-status",
			text: "🤖 AI is thinking..."
		});

		// Content area for streaming text
		this.contentArea = contentEl.createEl("div", { cls: "ai-streaming-content" });
		this.contentArea.createEl("div", { 
			cls: "ai-streaming-placeholder",
			text: "Waiting for AI response..."
		});

		// Button container
		this.buttonContainer = contentEl.createEl("div", { cls: "ai-modal-buttons" });
		
		// Cancel button (initially visible)
		this.cancelButton = this.buttonContainer.createEl("button", { 
			text: "Cancel", 
			cls: "ai-button-warning" 
		});
		this.cancelButton.addEventListener("click", () => {
			this.cancelRequest();
		});

		// Copy button (initially hidden)
		this.copyButton = this.buttonContainer.createEl("button", { 
			text: "Copy to Clipboard", 
			cls: "mod-cta",
			attr: { style: "display: none;" }
		});
		this.copyButton.addEventListener("click", () => {
			navigator.clipboard.writeText(this.fullText);
			new Notice("Copied to clipboard");
		});

		// Insert/Replace button (initially hidden)
		if (this.editor) {
			this.insertButton = this.buttonContainer.createEl("button", { 
				text: this.getInsertButtonText(), 
				cls: "mod-cta",
				attr: { style: "display: none;" }
			});
			this.insertButton.addEventListener("click", () => {
				this.insertContent();
			});
		}

		// Add custom styles for streaming
		this.addStreamingStyles();
	}

	private addStreamingStyles() {
		const style = document.createElement('style');
		style.textContent = `
			.ai-streaming-modal {
				width: 100%;
				max-width: 100%;
				min-width: auto;
				margin: 0;
				padding: 0;
				box-sizing: border-box;
			}
			
			.ai-streaming-header {
				display: flex;
				justify-content: space-between;
				align-items: center;
				margin-bottom: 15px;
				padding-bottom: 10px;
				border-bottom: 1px solid var(--background-modifier-border);
				width: 100%;
				max-width: 100%;
				box-sizing: border-box;
				flex-wrap: wrap;
			}
			.ai-streaming-status {
				font-size: 12px;
				color: var(--text-muted);
				display: flex;
				align-items: center;
				gap: 5px;
			}
			.ai-streaming-status.active::after {
				content: '';
				width: 8px;
				height: 8px;
				background: var(--color-accent);
				border-radius: 50%;
				animation: pulse 1.5s infinite;
			}
			.ai-streaming-content {
				min-height: 200px;
				max-height: 400px;
				overflow-y: auto;
				overflow-x: hidden;
				padding: 15px;
				background: var(--background-secondary);
				border-radius: 8px;
				margin-bottom: 15px;
				font-family: var(--font-monospace);
				font-size: 14px;
				line-height: 1.5;
				white-space: pre-wrap;
				word-wrap: break-word;
				word-break: break-word;
				width: 100%;
				max-width: 100%;
				box-sizing: border-box;
			}
			.ai-streaming-text {
				width: 100%;
				max-width: 100%;
				white-space: pre-wrap;
				word-wrap: break-word;
				word-break: break-word;
				overflow-wrap: break-word;
				box-sizing: border-box;
			}
			.ai-streaming-placeholder {
				color: var(--text-muted);
				font-style: italic;
				text-align: center;
				padding: 50px 20px;
			}
			.ai-streaming-cursor::after {
				content: '▋';
				color: var(--color-accent);
				animation: blink 1s infinite;
			}
			@keyframes pulse {
				0% { opacity: 1; }
				50% { opacity: 0.5; }
				100% { opacity: 1; }
			}
			@keyframes blink {
				0%, 50% { opacity: 1; }
				51%, 100% { opacity: 0; }
			}
		`;
		document.head.appendChild(style);
		
		// Store reference to remove on close
		(this as any)._streamingStyle = style;
	}

	updateContent(chunk: string, fullText: string) {
		this.fullText = fullText;
		
		// Update status
		this.statusEl.textContent = "🤖 Generating response...";
		this.statusEl.addClass('active');
		
		// Find existing text element or create new one
		let textEl = this.contentArea.querySelector('.ai-streaming-text') as HTMLElement;
		if (!textEl) {
			// Clear placeholder if this is the first update
			this.contentArea.empty();
			textEl = this.contentArea.createEl("div", { 
				cls: "ai-streaming-text ai-streaming-cursor"
			});
		}
		
		// Update the text content without clearing
		textEl.textContent = fullText;
		
		// Auto-scroll to bottom
		this.contentArea.scrollTop = this.contentArea.scrollHeight;
	}

	markComplete() {
		this.isComplete = true;
		
		// Update status
		this.statusEl.textContent = "✅ Complete";
		this.statusEl.removeClass('active');
		
		// Remove cursor
		const textEl = this.contentArea.querySelector('.ai-streaming-text');
		if (textEl) {
			textEl.removeClass('ai-streaming-cursor');
		}
		
		// Show action buttons, hide cancel
		this.cancelButton.style.display = 'none';
		this.copyButton.style.display = 'inline-block';
		if (this.insertButton) {
			this.insertButton.style.display = 'inline-block';
		}

		// Add close button
		const closeBtn = this.buttonContainer.createEl("button", { text: "Close" });
		closeBtn.addEventListener("click", () => this.close());
	}

	markError(error: string) {
		this.isComplete = true;
		
		// Update status
		this.statusEl.textContent = "❌ Error";
		this.statusEl.removeClass('active');
		
		// Show error in content area
		this.contentArea.empty();
		this.contentArea.createEl("div", { 
			cls: "ai-error-message",
			text: error,
			attr: { style: "color: var(--text-error); padding: 20px; text-align: center;" }
		});
		
		// Hide all buttons except close
		this.cancelButton.style.display = 'none';
		this.copyButton.style.display = 'none';
		if (this.insertButton) {
			this.insertButton.style.display = 'none';
		}

		// Add close button
		const closeBtn = this.buttonContainer.createEl("button", { text: "Close" });
		closeBtn.addEventListener("click", () => this.close());
	}

	cancelRequest() {
		// Cancel the AI request
		this.abortController.abort();
		this.plugin.aiService.cancelRequest(this.requestId);
		
		// Update UI
		this.statusEl.textContent = "🚫 Cancelled";
		this.statusEl.removeClass('active');
		
		this.cancelButton.textContent = "Cancelled";
		(this.cancelButton as HTMLButtonElement).disabled = true;
		
		// Add close button
		const closeBtn = this.buttonContainer.createEl("button", { text: "Close" });
		closeBtn.addEventListener("click", () => this.close());
		
		new Notice("AI request cancelled");
	}

	private getInsertButtonText(): string {
		switch (this.type) {
			case 'tags': return 'Append Tags';
			case 'polish': return 'Replace Content';
			case 'template': return 'Insert at Cursor';
			default: return 'Insert at Cursor';
		}
	}

	private insertContent() {
		if (!this.editor || !this.fullText) return;

		switch (this.type) {
			case 'tags':
				const currentContent = this.editor.getValue();
				const tags = this.fullText.split(', ').map(tag => `#${tag}`).join(' ');
				this.editor.setValue(currentContent + '\n\n' + tags);
				new Notice("Tags appended");
				break;
				
			case 'polish':
				const selection = this.editor.getSelection();
				if (selection) {
					this.editor.replaceSelection(this.fullText);
				} else {
					this.editor.setValue(this.fullText);
				}
				new Notice("Content replaced");
				break;
				
			default:
				this.editor.replaceSelection(this.fullText);
				new Notice("Content inserted");
				break;
		}
		
		this.close();
	}

	onClose() {
		// Clean up styles
		const style = (this as any)._streamingStyle;
		if (style && style.parentNode) {
			style.parentNode.removeChild(style);
		}

		// Cancel any ongoing request
		if (!this.isComplete) {
			this.cancelRequest();
		}

		const { contentEl } = this;
		contentEl.empty();
	}
}

// Modal for selecting polishing style
class StyleSelectionModal extends Modal {
	onSubmit: (style: 'concise' | 'detailed' | 'technical' | 'casual' | 'standard') => void;

	constructor(app: App, onSubmit: (style: 'concise' | 'detailed' | 'technical' | 'casual' | 'standard') => void) {
		super(app);
		this.onSubmit = onSubmit;
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.createEl("h2", { text: "Select Polishing Style" });

		const styleOptions = [
			{ value: 'standard', name: 'Standard', description: 'Improve clarity and readability while fixing grammatical errors' },
			{ value: 'concise', name: 'Concise', description: 'Make content brief and to the point while preserving key information' },
			{ value: 'detailed', name: 'Detailed', description: 'Expand content to be more comprehensive and thorough' },
			{ value: 'technical', name: 'Technical', description: 'Make content more technical and precise with appropriate terminology' },
			{ value: 'casual', name: 'Casual', description: 'Make content more conversational and easy to read' }
		];

		const container = contentEl.createEl("div", { cls: "style-selection-container" });
		container.style.marginTop = "20px";

		styleOptions.forEach(option => {
			const styleButton = container.createEl("button", { 
				cls: "style-option-button"
			});
			styleButton.style.width = "100%";
			styleButton.style.padding = "15px";
			styleButton.style.margin = "5px 0";
			styleButton.style.textAlign = "left";
			styleButton.style.border = "1px solid var(--background-modifier-border)";
			styleButton.style.borderRadius = "5px";
			styleButton.style.background = "var(--background-primary)";
			styleButton.style.cursor = "pointer";
			styleButton.style.transition = "all 0.2s";

			const titleEl = styleButton.createEl("div", { 
				text: option.name,
				cls: "style-option-title"
			});
			titleEl.style.fontWeight = "bold";
			titleEl.style.fontSize = "1.1em";
			titleEl.style.display = "block";
			titleEl.style.marginBottom = "0px";
			titleEl.style.paddingBottom = "12px";

			// Add a visual separator
			const separatorEl = styleButton.createEl("div");
			separatorEl.style.height = "8px";
			separatorEl.style.width = "100%";

			const descEl = styleButton.createEl("div", { 
				text: option.description,
				cls: "style-option-description"
			});
			descEl.style.fontSize = "0.9em";
			descEl.style.color = "var(--text-muted)";
			descEl.style.lineHeight = "1.4";
			descEl.style.display = "block";
			descEl.style.paddingTop = "0px";

			styleButton.addEventListener("mouseenter", () => {
				styleButton.style.backgroundColor = "var(--background-modifier-hover)";
				styleButton.style.borderColor = "var(--background-modifier-border-hover)";
			});

			styleButton.addEventListener("mouseleave", () => {
				styleButton.style.backgroundColor = "var(--background-primary)";
				styleButton.style.borderColor = "var(--background-modifier-border)";
			});

			styleButton.addEventListener("click", () => {
				this.close();
				this.onSubmit(option.value as any);
			});
		});

		// Cancel button
		const cancelButton = container.createEl("button", { 
			text: "Cancel",
			cls: "ai-button-secondary"
		});
		cancelButton.style.width = "100%";
		cancelButton.style.marginTop = "10px";
		cancelButton.addEventListener("click", () => {
			this.close();
		});
	}

	onClose() {
		const { contentEl } = this;
		contentEl.empty();
	}
}

// Modal for analyzing entered text
class TextAnalysisModal extends Modal {
	content: string;
	plugin: AIMarkdownAssistantPlugin;

	constructor(app: App, content: string, plugin: AIMarkdownAssistantPlugin) {
		super(app);
		this.content = content;
		this.plugin = plugin;
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.createEl("h2", { text: "Choose AI Analysis" });

		// Show a preview of the content
		const previewEl = contentEl.createEl("div", { cls: "content-preview" });
		previewEl.createEl("h4", { text: "Content Preview:" });
		const preview = contentEl.createEl("pre", { 
			text: this.content.substring(0, 200) + (this.content.length > 200 ? "..." : ""),
			cls: "ai-suggestion"
		});
		preview.style.maxHeight = "100px";
		preview.style.overflow = "auto";

		// Action buttons
		const buttonContainer = contentEl.createEl("div", { cls: "ai-modal-buttons" });

		const tagBtn = buttonContainer.createEl("button", { text: "Suggest Tags", cls: "ai-button" });
		tagBtn.addEventListener("click", async () => {
			this.close();
			try {
				new Notice('Generating tags...');
				const tags = await this.plugin.aiService.suggestTags(this.content);
				if (tags.length > 0) {
					new SuggestionModal(this.app, 'Suggested Tags', tags.join(', '), 'tags-input', null).open();
				} else {
					new Notice('No tags suggested');
				}
			} catch (error) {
				new Notice(`Error suggesting tags: ${error}`);
			}
		});

		const titleBtn = buttonContainer.createEl("button", { text: "Suggest Title", cls: "ai-button" });
		titleBtn.addEventListener("click", async () => {
			this.close();
			try {
				new Notice('Generating title...');
				const title = await this.plugin.aiService.suggestTitle(this.content);
				if (title) {
					new SuggestionModal(this.app, 'Suggested Title', title, 'title-input', null).open();
				} else {
					new Notice('No title suggested');
				}
			} catch (error) {
				new Notice(`Error suggesting title: ${error}`);
			}
		});

		const summaryBtn = buttonContainer.createEl("button", { text: "Summarize", cls: "ai-button" });
		summaryBtn.addEventListener("click", async () => {
			this.close();
			try {
				new Notice('Generating summary...');
				const summary = await this.plugin.aiService.summarizeContent(this.content);
				if (summary) {
					new SuggestionModal(this.app, 'Content Summary', summary, 'summary-input', null).open();
				} else {
					new Notice('No summary generated');
				}
			} catch (error) {
				new Notice(`Error summarizing content: ${error}`);
			}
		});

		const polishBtn = buttonContainer.createEl("button", { text: "Polish Content", cls: "ai-button" });
		polishBtn.addEventListener("click", async () => {
			this.close();
			try {
				new Notice('Polishing content...');
				const polished = await this.plugin.aiService.polishContent(this.content);
				if (polished && polished !== this.content) {
					new SuggestionModal(this.app, 'Polished Content', polished, 'polish-input', null).open();
				} else {
					new Notice('No improvements suggested');
				}
			} catch (error) {
				new Notice(`Error polishing content: ${error}`);
			}
		});

		const templateBtn = buttonContainer.createEl("button", { text: "Generate Template", cls: "ai-button" });
		templateBtn.addEventListener("click", async () => {
			this.close();
			try {
				new Notice('Generating note template...');
				const template = await this.plugin.aiService.generateNoteTemplate(this.content);
				if (template) {
					new SuggestionModal(this.app, 'Generated Note Template', template, 'template-input', null).open();
				} else {
					new Notice('No template generated');
				}
			} catch (error) {
				new Notice(`Error generating template: ${error}`);
			}
		});

		const similarBtn = buttonContainer.createEl("button", { text: "Find Similar Notes", cls: "ai-button" });
		similarBtn.addEventListener("click", async () => {
			this.close();
			try {
				// Get or create sidebar view
				const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_AI_ASSISTANT);
				let sidebarView: AIAssistantView;
				
				if (leaves.length > 0) {
					sidebarView = leaves[0].view as AIAssistantView;
				} else {
					// Activate the sidebar first
					await this.plugin.activateView();
					const newLeaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_AI_ASSISTANT);
					if (newLeaves.length > 0) {
						sidebarView = newLeaves[0].view as AIAssistantView;
					} else {
						new Notice('Could not open AI sidebar');
						return;
					}
				}
				
				new Notice('Finding similar notes...');
				const vaultPath = (this.app.vault.adapter as any).basePath;
				const similarNotes = await this.plugin.aiService.findSimilarNotes(
					this.content,
					vaultPath,
					this.plugin.settings.maxSimilarNotes
				);
				
				// Display results in sidebar
				sidebarView.displaySimilarNotesResults(similarNotes);
				
				if (similarNotes.length > 0) {
					new Notice(`✅ Found ${similarNotes.length} similar notes! Check the sidebar results.`);
				} else {
					new Notice('❌ No similar notes found');
				}
			} catch (error) {
				new Notice(`Error finding similar notes: ${error}`);
			}
		});

		const cancelBtn = buttonContainer.createEl("button", { text: "Cancel" });
		cancelBtn.addEventListener("click", () => this.close());
	}

	onClose() {
		const { contentEl } = this;
		contentEl.empty();
	}
}

// Modal for model selection
class ModelSelectionModal extends Modal {
	availableModels: string[];
	currentModel: string;
	title: string;
	description: string;
	onSelect: (model: string) => void;

	constructor(
		app: App, 
		availableModels: string[], 
		currentModel: string,
		title: string,
		description: string,
		onSelect: (model: string) => void
	) {
		super(app);
		this.availableModels = availableModels;
		this.currentModel = currentModel;
		this.title = title;
		this.description = description;
		this.onSelect = onSelect;
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.createEl("h2", { text: this.title });
		
		if (this.description) {
			contentEl.createEl("p", { text: this.description, cls: "model-description" });
		}

		// Current model indicator
		const currentEl = contentEl.createEl("div", { cls: "current-model" });
		currentEl.createEl("strong", { text: "Current Model: " });
		currentEl.createEl("span", { text: this.currentModel, cls: "current-model-name" });

		// Model list
		const modelListEl = contentEl.createEl("div", { cls: "model-list" });

		if (this.availableModels.length === 0) {
			modelListEl.createEl("p", { 
				text: "No models available. Make sure your AI provider is running and has models installed.",
				cls: "no-models-message"
			});
		} else {
			this.availableModels.forEach(model => {
				const modelEl = modelListEl.createEl("div", { 
					cls: `model-item ${model === this.currentModel ? 'current' : ''}` 
				});
				
				const nameEl = modelEl.createEl("div", { 
					text: model,
					cls: "model-name"
				});

				if (model === this.currentModel) {
					nameEl.createEl("span", { text: " (current)", cls: "current-indicator" });
				}

				modelEl.addEventListener("click", () => {
					this.onSelect(model);
					this.close();
				});

				// Add hover effect
				modelEl.addEventListener("mouseenter", () => {
					modelEl.addClass("hover");
				});
				modelEl.addEventListener("mouseleave", () => {
					modelEl.removeClass("hover");
				});
			});
		}

		// Cancel button
		const buttonContainer = contentEl.createEl("div", { cls: "ai-modal-buttons" });
		const cancelBtn = buttonContainer.createEl("button", { text: "Cancel" });
		cancelBtn.addEventListener("click", () => this.close());
	}

	onClose() {
		const { contentEl } = this;
		contentEl.empty();
	}
}

// Modal for AI chat functionality
class AIChatModal extends Modal {
	plugin: AIMarkdownAssistantPlugin;
	chatContainer: HTMLElement;
	userInput: HTMLTextAreaElement;
	sendButton: HTMLButtonElement;
	cancelButton: HTMLButtonElement;
	systemPromptInput: HTMLTextAreaElement;
	sessionId: string;
	currentRequestId: string | null = null;
	currentSession: {
		id: string;
		timestamp: number;
		systemPrompt: string;
		messages: Array<{
			role: 'user' | 'assistant';
			content: string;
			timestamp: number;
			metadata?: {
				outputTokens?: number;
				inputTokens?: number;
				tokensPerSecond?: number;
				totalDuration?: number;
				charPerSecond?: number;
			};
		}>;
	};

	constructor(app: App, plugin: AIMarkdownAssistantPlugin) {
		super(app);
		this.plugin = plugin;
		// Create new session or use existing one
		this.sessionId = this.plugin.settings.currentChatSessionId || this.generateSessionId();
		this.currentSession = this.loadOrCreateSession();
	}

	private generateSessionId(): string {
		return 'chat_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
	}

	private loadOrCreateSession() {
		// Try to find existing session
		const existingSession = this.plugin.settings.chatHistory.find(s => s.id === this.sessionId);
		if (existingSession) {
			return existingSession;
		}

		// Create new session
		const newSession = {
			id: this.sessionId,
			timestamp: Date.now(),
			systemPrompt: 'You are a helpful AI assistant.',
			messages: [] as Array<{
				role: 'user' | 'assistant';
				content: string;
				timestamp: number;
				metadata?: {
					outputTokens?: number;
					inputTokens?: number;
					tokensPerSecond?: number;
					totalDuration?: number;
					charPerSecond?: number;
				};
			}>
		};

		this.plugin.settings.chatHistory.push(newSession);
		this.plugin.settings.currentChatSessionId = this.sessionId;
		this.plugin.saveSettings();
		
		return newSession;
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass('ai-chat-modal');

		// Add CSS styles
		const style = document.createElement('style');
		style.textContent = `
			/* Override Obsidian's default modal styles */
			.modal-container:has(.ai-chat-modal) {
				width: 85vw !important;
				max-width: 1000px !important;
				left: 50% !important;
				transform: translateX(-50%) !important;
			}
			.modal:has(.ai-chat-modal) {
				width: 100% !important;
				max-width: none !important;
				padding: 0 !important;
				margin: 0 !important;
			}
			.modal-content:has(.ai-chat-modal) {
				width: 100% !important;
				max-width: none !important;
				padding: 0 !important;
				margin: 0 !important;
			}
			/* Force all possible Obsidian modal containers to full width */
			.modal-container:has(.ai-chat-modal) * {
				max-width: none !important;
			}
			.ai-chat-modal {
				width: 100% !important;
				max-width: none !important;
				height: auto;
				max-height: 90vh;
				min-height: 500px;
				background: var(--background-primary);
				border: 1px solid var(--background-modifier-border);
				border-radius: 8px;
				box-shadow: 0 8px 32px rgba(0, 0, 0, 0.1);
				overflow: hidden;
				box-sizing: border-box;
				margin: 0 !important;
				padding: 0 !important;
			}
			.ai-chat-container {
				display: flex;
				flex-direction: column;
				height: 100%;
				min-height: 500px;
				overflow: hidden;
				box-sizing: border-box;
				width: 100% !important;
				max-width: none !important;
			}
			.ai-chat-header {
				padding: 20px 24px 16px 24px;
				border-bottom: 1px solid var(--background-modifier-border);
				background: var(--background-secondary);
				flex-shrink: 0;
				width: 100% !important;
				max-width: none !important;
				box-sizing: border-box;
			}
			.ai-chat-header h2 {
				margin: 0 0 8px 0;
				font-size: 1.3em;
				font-weight: 600;
				color: var(--text-normal);
			}
			.session-info {
				font-size: 0.85em;
				color: var(--text-muted);
				margin: 0;
				opacity: 0.8;
			}
			.ai-chat-messages {
				padding: 20px 24px;
				flex: 1;
				overflow-y: auto;
				overflow-x: hidden;
				max-height: 300px;
				min-height: 200px;
				width: 100% !important;
				max-width: none !important;
				box-sizing: border-box;
			}
			.ai-chat-message {
				margin-bottom: 16px;
				padding: 14px 16px;
				border-radius: 12px;
				word-wrap: break-word;
				overflow-wrap: break-word;
				word-break: break-word;
				line-height: 1.5;
				box-sizing: border-box;
				max-width: 100%;
			}
			.ai-chat-message.user {
				background: var(--interactive-accent);
				color: var(--text-on-accent);
				margin-left: 60px;
				margin-right: 0;
				max-width: calc(100% - 60px);
			}
			.ai-chat-message.assistant {
				background: var(--background-secondary);
				color: var(--text-normal);
				margin-right: 60px;
				margin-left: 0;
				border: 1px solid var(--background-modifier-border);
				max-width: calc(100% - 60px);
			}
			.ai-chat-message.welcome {
				background: var(--background-secondary-alt);
				color: var(--text-normal);
				margin: 0;
				border: 1px solid var(--background-modifier-border);
			}
			.ai-chat-message .message-header {
				font-size: 0.8em;
				color: var(--text-muted);
				margin-bottom: 6px;
				font-weight: 500;
			}
			.ai-chat-message.user .message-header {
				color: rgba(255, 255, 255, 0.8);
			}
			.ai-chat-message .message-content {
				white-space: pre-wrap;
				word-wrap: break-word;
				overflow-wrap: break-word;
				line-height: 1.5;
			}
			.ai-chat-input-area {
				padding: 20px 24px 24px 24px;
				border-top: 1px solid var(--background-modifier-border);
				background: var(--background-primary);
				flex-shrink: 0;
				width: 100% !important;
				max-width: none !important;
				box-sizing: border-box;
			}
			.ai-chat-system-prompt {
				margin-bottom: 16px;
			}
			.ai-chat-system-prompt label {
				display: block;
				margin-bottom: 6px;
				font-weight: 500;
				font-size: 0.9em;
				color: var(--text-normal);
			}
			.ai-chat-system-prompt textarea {
				width: 100%;
				min-height: 60px;
				max-height: 120px;
				box-sizing: border-box;
				border: 1px solid var(--background-modifier-border);
				border-radius: 6px;
				padding: 10px 12px;
				font-size: 0.9em;
				font-family: var(--font-interface);
				background: var(--background-primary);
				color: var(--text-normal);
				resize: vertical;
			}
			.ai-chat-system-prompt textarea:focus {
				outline: none;
				border-color: var(--interactive-accent);
			}
			.ai-chat-user-input {
				display: flex;
				flex-direction: column;
				gap: 12px;
			}
			.ai-chat-user-input textarea {
				width: 100%;
				min-height: 80px;
				max-height: 150px;
				box-sizing: border-box;
				border: 2px solid var(--background-modifier-border);
				border-radius: 8px;
				padding: 12px 14px;
				font-size: 0.95em;
				font-family: var(--font-interface);
				background: var(--background-primary);
				color: var(--text-normal);
				resize: vertical;
				transition: border-color 0.2s ease;
			}
			.ai-chat-user-input textarea:focus {
				outline: none;
				border-color: var(--interactive-accent);
			}
			.ai-chat-controls {
				display: flex;
				justify-content: space-between;
				align-items: center;
				gap: 12px;
				margin-top: 4px;
			}
			.ai-chat-button-group {
				display: flex;
				gap: 8px;
				flex-wrap: wrap;
			}
			.ai-chat-button {
				padding: 10px 16px;
				border: none;
				border-radius: 6px;
				background: var(--interactive-accent);
				color: var(--text-on-accent);
				cursor: pointer;
				font-size: 0.9em;
				font-weight: 500;
				white-space: nowrap;
				transition: all 0.2s ease;
				min-height: 36px;
				display: inline-flex;
				align-items: center;
				justify-content: center;
			}
			.ai-chat-button:hover {
				background: var(--interactive-accent-hover);
				transform: translateY(-1px);
			}
			.ai-chat-button:active {
				transform: translateY(0);
			}
			.ai-chat-button:disabled {
				opacity: 0.6;
				cursor: not-allowed;
				transform: none;
			}
			.ai-chat-button.secondary {
				background: var(--background-secondary);
				color: var(--text-normal);
				border: 1px solid var(--background-modifier-border);
			}
			.ai-chat-button.secondary:hover {
				background: var(--background-modifier-hover);
			}
			.ai-chat-button.small {
				padding: 8px 12px;
				font-size: 0.85em;
				min-height: 32px;
			}
			
			/* Responsive design */
			@media (max-width: 1200px) {
				.modal-container:has(.ai-chat-modal) {
					width: 90vw !important;
					max-width: 900px !important;
				}
			}
			@media (max-width: 900px) {
				.modal-container:has(.ai-chat-modal) {
					width: 92vw !important;
					max-width: none !important;
				}
				.ai-chat-modal {
					max-height: 85vh;
				}
				.ai-chat-header {
					padding: 16px 20px 12px 20px;
				}
				.ai-chat-messages {
					padding: 16px 20px;
				}
				.ai-chat-input-area {
					padding: 16px 20px 20px 20px;
				}
				.ai-chat-message.user {
					margin-left: 40px;
					max-width: calc(100% - 40px);
				}
				.ai-chat-message.assistant {
					margin-right: 40px;
					max-width: calc(100% - 40px);
				}
			}
			@media (max-width: 600px) {
				.modal-container:has(.ai-chat-modal) {
					width: 95vw !important;
				}
				.ai-chat-modal {
					max-height: 90vh;
				}
				.ai-chat-controls {
					flex-direction: column;
					align-items: stretch;
					gap: 8px;
				}
				.ai-chat-button-group {
					justify-content: center;
					width: 100%;
				}
				.ai-chat-button {
					flex: 1;
					min-width: 0;
				}
				.ai-chat-message.user {
					margin-left: 20px;
					max-width: calc(100% - 20px);
				}
				.ai-chat-message.assistant {
					margin-right: 20px;
					max-width: calc(100% - 20px);
				}
			}
			@media (max-width: 400px) {
				.modal-container:has(.ai-chat-modal) {
					width: 98vw !important;
				}
				.ai-chat-message.user,
				.ai-chat-message.assistant {
					margin-left: 10px;
					margin-right: 10px;
					max-width: calc(100% - 20px);
				}
				.ai-chat-header {
					padding: 12px 16px 8px 16px;
				}
				.ai-chat-messages {
					padding: 12px 16px;
				}
				.ai-chat-input-area {
					padding: 12px 16px 16px 16px;
				}
			}
		`;
		document.head.appendChild(style);

		// Store reference for cleanup
		(this as any)._chatStyle = style;

		// Header
		const header = contentEl.createEl('div', { cls: 'ai-chat-header' });
		header.createEl('h2', { text: '🤖 Chat with AI' });
		
		const sessionInfo = header.createEl('div', { cls: 'session-info' });
		sessionInfo.style.fontSize = '0.8em';
		sessionInfo.style.color = 'var(--text-muted)';
		sessionInfo.textContent = `Session: ${new Date(this.currentSession.timestamp).toLocaleString()}`;

		// Main container
		const container = contentEl.createEl('div', { cls: 'ai-chat-container' });

		// Messages area
		this.chatContainer = container.createEl('div', { cls: 'ai-chat-messages' });
		this.renderMessages();

		// Input area
		const inputArea = container.createEl('div', { cls: 'ai-chat-input-area' });

		// System prompt section
		const systemPromptSection = inputArea.createEl('div', { cls: 'ai-chat-system-prompt' });
		systemPromptSection.createEl('label', { text: 'System Prompt:' });
		this.systemPromptInput = systemPromptSection.createEl('textarea', {
			placeholder: 'Enter system prompt (defines AI behavior)...',
			value: this.currentSession.systemPrompt
		}) as HTMLTextAreaElement;

		// User input section
		const userInputSection = inputArea.createEl('div', { cls: 'ai-chat-user-input' });
		this.userInput = userInputSection.createEl('textarea', {
			placeholder: 'Type your message here...'
		}) as HTMLTextAreaElement;

		// Controls - moved under the textarea
		const controls = userInputSection.createEl('div', { cls: 'ai-chat-controls' });
		
		// Primary action group
		const primaryGroup = controls.createEl('div', { cls: 'ai-chat-button-group' });
		this.sendButton = primaryGroup.createEl('button', { 
			text: 'Send', 
			cls: 'ai-chat-button'
		}) as HTMLButtonElement;
		
		this.cancelButton = primaryGroup.createEl('button', { 
			text: 'Cancel', 
			cls: 'ai-chat-button cancel',
			attr: { style: 'display: none; background-color: var(--interactive-accent-hover); color: white;' }
		}) as HTMLButtonElement;

		// Quick actions group  
		const quickActionsGroup = controls.createEl('div', { cls: 'ai-chat-button-group' });
		
		const copyLastBtn = quickActionsGroup.createEl('button', { 
			text: 'Copy Last', 
			cls: 'ai-chat-button secondary small'
		});
		
		const copyAllBtn = quickActionsGroup.createEl('button', { 
			text: 'Copy All', 
			cls: 'ai-chat-button secondary small'
		});

		// Session management group
		const sessionGroup = controls.createEl('div', { cls: 'ai-chat-button-group' });
		
		const newSessionBtn = sessionGroup.createEl('button', { 
			text: 'New Session', 
			cls: 'ai-chat-button secondary small'
		});

		// Event listeners
		this.sendButton.addEventListener('click', () => this.sendMessage());
		this.cancelButton.addEventListener('click', () => this.cancelCurrentRequest());
		copyLastBtn.addEventListener('click', () => this.copyLastOutput());
		copyAllBtn.addEventListener('click', () => this.copyAllMessages());
		newSessionBtn.addEventListener('click', () => this.startNewSession());

		// Handle Enter key (Shift+Enter for newline, Enter to send)
		this.userInput.addEventListener('keydown', (e) => {
			if (e.key === 'Enter' && !e.shiftKey) {
				e.preventDefault();
				this.sendMessage();
			}
			// ESC key to cancel current request
			if (e.key === 'Escape' && this.currentRequestId) {
				e.preventDefault();
				this.cancelCurrentRequest();
			}
		});

		// Update system prompt when changed
		this.systemPromptInput.addEventListener('input', () => {
			this.currentSession.systemPrompt = this.systemPromptInput.value;
			this.saveSession();
		});

		// Focus user input
		setTimeout(() => this.userInput.focus(), 100);
		
		// Add global ESC key handler for the modal
		this.contentEl.addEventListener('keydown', (e) => {
			if (e.key === 'Escape' && this.currentRequestId) {
				e.preventDefault();
				e.stopPropagation();
				this.cancelCurrentRequest();
			}
		});
	}

	private renderMessages() {
		this.chatContainer.empty();
		
		if (this.currentSession.messages.length === 0) {
			const welcomeMsg = this.chatContainer.createEl('div', { cls: 'ai-chat-message welcome' });
			welcomeMsg.innerHTML = `
				<div class="message-content">
					👋 Welcome to AI Chat! Start a conversation by typing a message below.
					<br><br>
					💡 <strong>Tips:</strong>
					<br>• Use the system prompt to define how the AI should behave
					<br>• Press Enter to send, Shift+Enter for new line
					<br>• Chat history is automatically saved
					<br>• Use "Copy All" to copy the entire conversation
				</div>
			`;
			return;
		}

		this.currentSession.messages.forEach(message => {
			const messageEl = this.chatContainer.createEl('div', { 
				cls: `ai-chat-message ${message.role}` 
			});
			
			const header = messageEl.createEl('div', { cls: 'message-header' });
			header.textContent = `${message.role === 'user' ? '👤 You' : '🤖 AI'} • ${new Date(message.timestamp).toLocaleTimeString()}`;
			
			const content = messageEl.createEl('div', { cls: 'message-content' });
			content.textContent = message.content;
			
			// Add token statistics for AI messages
			if (message.role === 'assistant' && message.metadata) {
				const meta = message.metadata;
				const tokenInfo = messageEl.createEl('div', { cls: 'ai-token-stats' });
				
				const stats = [];
				if (meta.outputTokens && meta.outputTokens > 0) {
					stats.push(`${meta.outputTokens} tokens`);
				}
				if (meta.tokensPerSecond && meta.tokensPerSecond > 0) {
					stats.push(`${meta.tokensPerSecond} tok/s`);
				} else if (meta.charPerSecond && meta.charPerSecond > 0) {
					stats.push(`${meta.charPerSecond} char/s`);
				}
				if (meta.totalDuration) {
					stats.push(`${meta.totalDuration}ms`);
				}
				
				if (stats.length > 0) {
					tokenInfo.textContent = `📊 ${stats.join(' • ')}`;
				}
			}
		});
		
		// Auto-scroll to bottom after rendering messages
		setTimeout(() => {
			this.chatContainer.scrollTop = this.chatContainer.scrollHeight;
		}, 10);
	}

	private async sendMessage() {
		const userMessage = this.userInput.value.trim();
		if (!userMessage) return;

		// Disable send button and show cancel button
		this.sendButton.disabled = true;
		this.sendButton.textContent = 'Sending...';
		this.sendButton.style.display = 'none';
		this.cancelButton.style.display = 'inline-block';

		try {
			// Add user message
			this.currentSession.messages.push({
				role: 'user',
				content: userMessage,
				timestamp: Date.now()
			});

			// Clear input and re-render
			this.userInput.value = '';
			this.renderMessages();

			// Add placeholder for AI response that will be updated in real-time
			const aiMessageIndex = this.currentSession.messages.length;
			this.currentSession.messages.push({
				role: 'assistant',
				content: '',
				timestamp: Date.now()
			});
			this.renderMessages();

			// Get reference to the AI message element that was just created
			const allMessages = this.chatContainer.querySelectorAll('.ai-chat-message');
			const currentMessageElement = allMessages[allMessages.length - 1] as HTMLElement;
			const contentElement = currentMessageElement?.querySelector('.message-content') as HTMLElement;

			// Build conversation context for AI
			const conversationContext = this.buildConversationContext();
			
			// Generate AI response with streaming
			const requestId = 'chat_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
			this.currentRequestId = requestId;
			
			const aiResponse = await this.plugin.aiService.generateTextStreaming(
				conversationContext,
				0.7, // temperature
				undefined, // max tokens (unlimited)
				requestId,
				(chunk: string, fullText: string, metadata?: any) => {
					// Update the AI message in real-time
					this.currentSession.messages[aiMessageIndex].content = fullText;
					
					// Store metadata when received (usually at the end)
					if (metadata && metadata.tokenStats) {
						this.currentSession.messages[aiMessageIndex].metadata = {
							outputTokens: metadata.tokenStats.outputTokens,
							inputTokens: metadata.tokenStats.inputTokens,
							tokensPerSecond: metadata.tokenStats.tokensPerSecond,
							totalDuration: metadata.tokenStats.totalDuration,
							charPerSecond: metadata.tokenStats.charPerSecond
						};
						
						// Re-render to show token stats
						this.renderMessages();
						
						// Maintain scroll position after re-render
						setTimeout(() => {
							this.chatContainer.scrollTop = this.chatContainer.scrollHeight;
						}, 10);
					}
					
					// Update content safely - use textContent for plain text display
					if (contentElement) {
						// Use textContent to ensure all content is displayed as plain text
						// This prevents any HTML interpretation and content hiding
						contentElement.textContent = fullText;
						
						// Ensure the container is scrolled to the bottom to show new content
						// Use requestAnimationFrame for smooth scrolling (only if no metadata to avoid double-scroll)
						if (!metadata) {
							requestAnimationFrame(() => {
								this.chatContainer.scrollTop = this.chatContainer.scrollHeight;
							});
						}
					}
					
					// Save session periodically during streaming to ensure content is preserved
					// But only save every few chunks to avoid excessive saves
					if (fullText.length % 50 === 0) {
						this.saveSession();
					}
				},
			this.currentSession.systemPrompt // system prompt parameter
		);

		// Only update final response if it's different and not empty
			// The streaming callback already updates the content, so we only need to update if there's a difference
			if (aiResponse && aiResponse !== this.currentSession.messages[aiMessageIndex].content) {
				this.currentSession.messages[aiMessageIndex].content = aiResponse;
				
				// Update the displayed content as well
				if (contentElement) {
					contentElement.textContent = aiResponse;
				}
			}

			// Save session after final update
			this.saveSession();

		} catch (error) {
			new Notice(`Error: ${error}`);
			console.error('Chat error:', error);
			
			// If there was an error, remove the empty AI message
			if (this.currentSession.messages.length > 0 && 
				this.currentSession.messages[this.currentSession.messages.length - 1].role === 'assistant' &&
				this.currentSession.messages[this.currentSession.messages.length - 1].content === '') {
				this.currentSession.messages.pop();
			}
			this.renderMessages();
		} finally {
			// Clear current request ID and restore button states
			this.currentRequestId = null;
			this.sendButton.disabled = false;
			this.sendButton.textContent = 'Send';
			this.sendButton.style.display = 'inline-block';
			this.cancelButton.style.display = 'none';
			this.userInput.focus();
		}
	}

	private cancelCurrentRequest() {
		if (this.currentRequestId) {
			console.log(`Cancelling chat request: ${this.currentRequestId}`);
			this.plugin.aiService.cancelRequest(this.currentRequestId);
			
			// Remove the incomplete AI message if it exists
			if (this.currentSession.messages.length > 0 && 
				this.currentSession.messages[this.currentSession.messages.length - 1].role === 'assistant' &&
				this.currentSession.messages[this.currentSession.messages.length - 1].content === '') {
				this.currentSession.messages.pop();
			}
			
			this.renderMessages();
			this.saveSession();
			
			// Restore button states immediately
			this.currentRequestId = null;
			this.sendButton.disabled = false;
			this.sendButton.textContent = 'Send';
			this.sendButton.style.display = 'inline-block';
			this.cancelButton.style.display = 'none';
			this.userInput.focus();
			
			new Notice('Chat request cancelled');
		}
	}

	private buildConversationContext(): string {
		// Build a conversation context from recent messages
		// Include last 10 messages to provide context while staying within token limits
		const recentMessages = this.currentSession.messages.slice(-10);
		
		let context = '';
		recentMessages.forEach(msg => {
			if (msg.role === 'user') {
				context += `Human: ${msg.content}\n\n`;
			} else {
				context += `Assistant: ${msg.content}\n\n`;
			}
		});

		return context;
	}

	private copyLastOutput() {
		if (this.currentSession.messages.length === 0) {
			new Notice('No messages to copy');
			return;
		}

		// Find the last AI assistant message
		const lastAIMessage = [...this.currentSession.messages]
			.reverse()
			.find(msg => msg.role === 'assistant');

		if (!lastAIMessage) {
			new Notice('No AI response found to copy');
			return;
		}

		navigator.clipboard.writeText(lastAIMessage.content);
		new Notice('Last AI response copied to clipboard');
	}

	private copyAllMessages() {
		if (this.currentSession.messages.length === 0) {
			new Notice('No messages to copy');
			return;
		}

		let conversationText = `AI Chat Session - ${new Date(this.currentSession.timestamp).toLocaleString()}\n`;
		conversationText += `System Prompt: ${this.currentSession.systemPrompt}\n`;
		conversationText += '='.repeat(50) + '\n\n';

		this.currentSession.messages.forEach(message => {
			const role = message.role === 'user' ? 'You' : 'AI';
			const timestamp = new Date(message.timestamp).toLocaleTimeString();
			conversationText += `${role} (${timestamp}):\n${message.content}\n\n`;
		});

		navigator.clipboard.writeText(conversationText);
		new Notice('Conversation copied to clipboard');
	}

	private startNewSession() {
		// Save current session first
		this.saveSession();

		// Create new session
		this.sessionId = this.generateSessionId();
		this.currentSession = {
			id: this.sessionId,
			timestamp: Date.now(),
			systemPrompt: 'You are a helpful AI assistant.',
			messages: [] as Array<{
				role: 'user' | 'assistant';
				content: string;
				timestamp: number;
			}>
		};

		// Update plugin settings
		this.plugin.settings.chatHistory.push(this.currentSession);
		this.plugin.settings.currentChatSessionId = this.sessionId;
		this.plugin.saveSettings();

		// Update UI
		this.systemPromptInput.value = this.currentSession.systemPrompt;
		this.renderMessages();
		this.userInput.focus();

		// Update session info in header
		const sessionInfo = this.contentEl.querySelector('.session-info');
		if (sessionInfo) {
			sessionInfo.textContent = `Session: ${new Date(this.currentSession.timestamp).toLocaleString()}`;
		}

		new Notice('Started new chat session');
	}

	private saveSession() {
		// Update the session in the history array
		const sessionIndex = this.plugin.settings.chatHistory.findIndex(s => s.id === this.sessionId);
		if (sessionIndex >= 0) {
			this.plugin.settings.chatHistory[sessionIndex] = this.currentSession;
			console.log(`Updated existing session ${this.sessionId} with ${this.currentSession.messages.length} messages`);
		} else {
			console.log(`Session ${this.sessionId} not found in history, this should not happen`);
		}
		
		// Limit history to last 10 sessions to prevent unlimited growth
		if (this.plugin.settings.chatHistory.length > 10) {
			this.plugin.settings.chatHistory = this.plugin.settings.chatHistory.slice(-10);
		}

		this.plugin.saveSettings();
	}

	onClose() {
		// Cancel any active request before closing
		if (this.currentRequestId) {
			console.log(`Auto-cancelling chat request on modal close: ${this.currentRequestId}`);
			this.plugin.aiService.cancelRequest(this.currentRequestId);
			this.currentRequestId = null;
		}
		
		// Save session on close
		this.saveSession();
		
		// Remove added styles
		const chatStyle = (this as any)._chatStyle;
		if (chatStyle && chatStyle.parentNode) {
			document.head.removeChild(chatStyle);
		}
	}
}

// Settings tab
class AIMarkdownAssistantSettingTab extends PluginSettingTab {
	plugin: AIMarkdownAssistantPlugin;

	constructor(app: App, plugin: AIMarkdownAssistantPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;

		containerEl.empty();

		containerEl.createEl('h2', { text: 'AI Markdown Assistant Settings' });

		// Provider Management Section
		containerEl.createEl('h3', { text: 'AI Provider Configuration' });

		// Provider status display
		const statusEl = containerEl.createEl('div', { cls: 'provider-status' });
		const updateStatus = async () => {
			try {
				const activeProvider = this.plugin.aiService.getActiveProvider();
				if (activeProvider) {
					const testResult = await activeProvider.testConnection();
					statusEl.innerHTML = `
						<p><strong>Active Provider:</strong> ${activeProvider.getDisplayName()}</p>
						<p><strong>Status:</strong> ${testResult.success ? '🟢 Connected' : '🔴 Disconnected'}</p>
						${!testResult.success ? `<p><strong>Error:</strong> ${testResult.message}</p>` : ''}
					`;
				} else {
					statusEl.innerHTML = '<p><strong>Status:</strong> 🔴 No active provider</p>';
				}
			} catch (error) {
				statusEl.innerHTML = `<p><strong>Status:</strong> 🔴 Error checking status: ${error}</p>`;
			}
		};
		
		// Initial status update
		updateStatus();

		// Active provider selection
		new Setting(containerEl)
			.setName('Active Provider')
			.setDesc('Choose which AI service to use')
			.addDropdown(dropdown => {
				dropdown.addOption('ollama', 'Ollama (Local)');
				dropdown.addOption('lmstudio', 'LMStudio (Local)');
				dropdown.addOption('openai', 'OpenAI (Cloud)');
				
				dropdown.setValue(this.plugin.settings.activeProvider);
				dropdown.onChange(async (value: 'ollama' | 'lmstudio' | 'openai') => {
					// Enable the selected provider and disable others to avoid conflicts
					for (const provider of this.plugin.settings.providers) {
						provider.enabled = (provider.type === value);
					}
					
					this.plugin.settings.activeProvider = value;
					await this.plugin.saveSettings();
					this.plugin.aiService.setActiveProvider(value);
					new Notice(`Switched to ${value} provider`);
					// Refresh the display to show relevant settings and update status
					this.display();
				});
			});

		// Get current provider settings
		const currentProviderSettings = this.plugin.settings.providers.find(p => p.type === this.plugin.settings.activeProvider);
		if (!currentProviderSettings) {
			containerEl.createEl('p', { text: 'Provider settings not found. Please check your configuration.' });
			return;
		}

		// Provider-specific settings
		if (this.plugin.settings.activeProvider === 'ollama') {
			new Setting(containerEl)
				.setName('Ollama URL')
				.setDesc('The URL where Ollama is running')
				.addText(text => text
					.setPlaceholder('http://localhost:11434')
					.setValue(currentProviderSettings.config.baseUrl || 'http://localhost:11434')
					.onChange(async (value) => {
						currentProviderSettings.config.baseUrl = value;
						await this.plugin.saveSettings();
					}));
		} else if (this.plugin.settings.activeProvider === 'lmstudio') {
			new Setting(containerEl)
				.setName('LMStudio URL')
				.setDesc('The URL where LMStudio is running')
				.addText(text => text
					.setPlaceholder('http://localhost:1234')
					.setValue(currentProviderSettings.config.baseUrl || 'http://localhost:1234')
					.onChange(async (value) => {
						currentProviderSettings.config.baseUrl = value;
						await this.plugin.saveSettings();
					}));
		} else if (this.plugin.settings.activeProvider === 'openai') {
			new Setting(containerEl)
				.setName('OpenAI API Key')
				.setDesc('Your OpenAI API key')
				.addText(text => text
					.setPlaceholder('sk-...')
					.setValue(currentProviderSettings.config.apiKey || '')
					.onChange(async (value) => {
						currentProviderSettings.config.apiKey = value;
						await this.plugin.saveSettings();
					}));

			new Setting(containerEl)
				.setName('OpenAI Base URL')
				.setDesc('Custom OpenAI-compatible API base URL (optional)')
				.addText(text => text
					.setPlaceholder('https://api.openai.com/v1')
					.setValue(currentProviderSettings.config.baseUrl || 'https://api.openai.com/v1')
					.onChange(async (value) => {
						currentProviderSettings.config.baseUrl = value;
						await this.plugin.saveSettings();
					}));
		}

		// Legacy Ollama URL setting (for backward compatibility)
		if (this.plugin.settings.activeProvider === 'ollama') {
			new Setting(containerEl)
				.setName('Ollama URL (Legacy)')
				.setDesc('Kept for backward compatibility - changes sync with provider settings')
				.addText(text => text
					.setPlaceholder('http://localhost:11434')
					.setValue(this.plugin.settings.ollamaUrl)
					.onChange(async (value) => {
						this.plugin.settings.ollamaUrl = value;
						// Also update the provider settings
						const ollamaProvider = this.plugin.settings.providers.find(p => p.type === 'ollama');
						if (ollamaProvider) {
							ollamaProvider.config.baseUrl = value;
						}
						await this.plugin.saveSettings();
					}));
		}

		// Model Management Section
		containerEl.createEl('h3', { text: 'Model Management' });

		// Refresh models button
		new Setting(containerEl)
			.setName('Refresh Available Models')
			.setDesc('Query Ollama for available models')
			.addButton(button => button
				.setButtonText('Refresh Models')
				.setCta()
				.onClick(async () => {
					button.setButtonText('Refreshing...');
					button.setDisabled(true);
					try {
						await this.plugin.refreshModelsWithFeedback();
						// Refresh the settings display to update dropdowns
						this.display();
					} catch (error) {
						new Notice(`Error refreshing models: ${error}`);
					} finally {
						button.setButtonText('Refresh Models');
						button.setDisabled(false);
					}
				}));

		// Generation model selection
		const generationSetting = new Setting(containerEl)
			.setName('Generation Model')
			.setDesc('Model to use for text generation tasks (tags, titles, summaries, etc.)');

		// Get available models using the same method as the command
		this.plugin.aiService.getAvailableGenerationModels().then(availableModels => {
			if (availableModels.length > 0) {
				// Clear any existing controls
				generationSetting.controlEl.empty();
				
				generationSetting.addDropdown(dropdown => {
					// Add available models to dropdown
					availableModels.forEach(model => {
						dropdown.addOption(model, model);
					});
					
					// Set current value (or first model if current isn't available)
					const currentModel = this.plugin.settings.generationModel;
					if (availableModels.includes(currentModel)) {
						dropdown.setValue(currentModel);
					} else if (availableModels.length > 0) {
						// Current model isn't available, default to first available model
						dropdown.setValue(availableModels[0]);
						this.plugin.settings.generationModel = availableModels[0];
						this.plugin.saveSettings();
					}
					
					dropdown.onChange(async (value) => {
						this.plugin.settings.generationModel = value;
						await this.plugin.saveSettings();
						this.plugin.aiService.setGenerationModel(value);
						new Notice(`Generation model set to: ${value}`);
					});
				});
			} else {
				// Fallback to text input if no models found
				generationSetting.addText(text => text
					.setPlaceholder('phi4-mini')
					.setValue(this.plugin.settings.generationModel)
					.onChange(async (value) => {
						this.plugin.settings.generationModel = value;
						await this.plugin.saveSettings();
						this.plugin.aiService.setGenerationModel(value);
					}));
			}
		}).catch(error => {
			console.error('Error loading generation models for settings:', error);
			// Fallback to text input on error
			generationSetting.addText(text => text
				.setPlaceholder('phi4-mini')
				.setValue(this.plugin.settings.generationModel)
				.onChange(async (value) => {
					this.plugin.settings.generationModel = value;
					await this.plugin.saveSettings();
					this.plugin.aiService.setGenerationModel(value);
				}));
		});

		// Embedding model selection
		const embeddingSetting = new Setting(containerEl)
			.setName('Embedding Model')
			.setDesc('Model to use for creating embeddings (finding similar notes)');

		// Get embedding-specific models for the dropdown
		this.plugin.aiService.getAvailableEmbeddingModels().then(embeddingModels => {
			if (embeddingModels.length > 0) {
				// Clear any existing controls
				embeddingSetting.controlEl.empty();
				
				embeddingSetting.addDropdown(dropdown => {
					// Add only embedding models to dropdown
					embeddingModels.forEach(model => {
						dropdown.addOption(model, model);
					});
					
					// Set current value (or first embedding model if current isn't an embedding model)
					const currentModel = this.plugin.settings.embeddingModel;
					if (embeddingModels.includes(currentModel)) {
						dropdown.setValue(currentModel);
					} else if (embeddingModels.length > 0) {
						// Current model isn't an embedding model, default to first embedding model
						dropdown.setValue(embeddingModels[0]);
						this.plugin.settings.embeddingModel = embeddingModels[0];
						this.plugin.saveSettings();
					}
					
					dropdown.onChange(async (value) => {
						this.plugin.settings.embeddingModel = value;
						await this.plugin.saveSettings();
						this.plugin.aiService.setEmbeddingModel(value);
						new Notice(`Embedding model set to: ${value}. Note: This will require rebuilding the embeddings cache.`);
					});
				});
			} else {
				// Fallback to text input if no embedding models found
				embeddingSetting.addText(text => text
					.setPlaceholder('nomic-embed-text')
					.setValue(this.plugin.settings.embeddingModel)
					.onChange(async (value) => {
						this.plugin.settings.embeddingModel = value;
						await this.plugin.saveSettings();
						this.plugin.aiService.setEmbeddingModel(value);
					}));
			}
		}).catch(error => {
			console.error('Error loading embedding models for settings:', error);
			// Fallback to text input on error
			embeddingSetting.addText(text => text
				.setPlaceholder('nomic-embed-text')
				.setValue(this.plugin.settings.embeddingModel)
				.onChange(async (value) => {
					this.plugin.settings.embeddingModel = value;
					await this.plugin.saveSettings();
					this.plugin.aiService.setEmbeddingModel(value);
				}));
		});

		// Show model info if available
		if (this.plugin.settings.availableModels.length > 0) {
			const modelInfo = containerEl.createEl('div', { cls: 'model-info' });
			modelInfo.createEl('p', { 
				text: `${this.plugin.settings.availableModels.length} models available`,
				cls: 'model-count'
			});
			
			if (this.plugin.settings.lastModelRefresh > 0) {
				const refreshTime = new Date(this.plugin.settings.lastModelRefresh).toLocaleString();
				modelInfo.createEl('p', { 
					text: `Last refreshed: ${refreshTime}`,
					cls: 'model-refresh-time'
				});
			}
		} else {
			const noModelsEl = containerEl.createEl('div', { cls: 'no-models-warning' });
			noModelsEl.createEl('p', { 
				text: '⚠️ No models loaded. Click "Refresh Models" to load available models from Ollama.',
				cls: 'warning-text'
			});
		}

		// Thinking mode setting
		new Setting(containerEl)
			.setName('Enable Thinking Mode')
			.setDesc('Enable thinking mode for compatible models (e.g., DeepSeek-R1). When enabled, models will show their reasoning process, which will be filtered out from the final response. ⚠️ Warning: This will significantly increase response time as the model needs to generate additional reasoning tokens.')
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.enableThinking)
				.onChange(async (value) => {
					this.plugin.settings.enableThinking = value;
					await this.plugin.saveSettings();
					this.plugin.aiService.setThinkingMode(value);
					new Notice(`Thinking mode ${value ? 'enabled' : 'disabled'}`);
				}));

		// Performance Settings Section
		containerEl.createEl('h3', { text: 'UI Settings' });

		new Setting(containerEl)
			.setName('Streaming Batch Size')
			.setDesc('Number of streaming chunks to process before updating the UI. Higher values reduce overhead but may appear less responsive.')
			.addSlider(slider => slider
				.setLimits(1, 20, 1)
				.setValue(this.plugin.settings.streamingBatchSize)
				.setDynamicTooltip()
				.onChange(async (value) => {
					this.plugin.settings.streamingBatchSize = value;
					await this.plugin.saveSettings();
				}));

		// Token Limits Section - Collapsible
		const tokenLimitsHeaderEl = containerEl.createEl('div', { 
			cls: 'setting-item',
			attr: { style: 'padding: 12px 0; border-bottom: 1px solid var(--background-modifier-border); cursor: pointer; display: flex; align-items: center; justify-content: space-between;' }
		});
		
		const headerTextEl = tokenLimitsHeaderEl.createEl('h3', { 
			text: 'Token Limits Configuration',
			attr: { style: 'margin: 0; flex: 1;' }
		});
		
		const toggleIconEl = tokenLimitsHeaderEl.createEl('span', {
			text: this.plugin.settings.tokenLimitsCollapsed ? '▶' : '▼',
			attr: { style: 'font-size: 12px; margin-left: 8px; transition: transform 0.2s ease;' }
		});

		const tokenLimitsContentEl = containerEl.createEl('div', {
			attr: { 
				style: this.plugin.settings.tokenLimitsCollapsed ? 'display: none;' : 'display: block;'
			}
		});

		// Click handler for the header
		tokenLimitsHeaderEl.addEventListener('click', async () => {
			this.plugin.settings.tokenLimitsCollapsed = !this.plugin.settings.tokenLimitsCollapsed;
			await this.plugin.saveSettings();
			
			// Update the icon
			toggleIconEl.textContent = this.plugin.settings.tokenLimitsCollapsed ? '▶' : '▼';
			
			// Toggle content visibility
			tokenLimitsContentEl.style.display = this.plugin.settings.tokenLimitsCollapsed ? 'none' : 'block';
		});

		// Unlimited tokens option
		new Setting(tokenLimitsContentEl)
			.setName('Use Unlimited Tokens')
			.setDesc('Remove token limits for all operations. This may result in longer generation times and higher resource usage.')
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.useUnlimitedTokens)
				.onChange(async (value) => {
					this.plugin.settings.useUnlimitedTokens = value;
					await this.plugin.saveSettings();
					// Refresh display to show/hide token limit controls
					this.display();
				}));

		// Only show token limit controls if unlimited tokens is disabled
		if (!this.plugin.settings.useUnlimitedTokens) {
			// Reset to defaults button
			new Setting(tokenLimitsContentEl)
				.setName('Reset Token Limits')
				.setDesc('Reset all token limits to default values')
				.addButton(button => button
					.setButtonText('Reset to Defaults')
					.onClick(async () => {
						// Reset token limits to default values
						this.plugin.settings.tokenLimits = {
							tagSuggestion: { thinking: 500, nonThinking: 100 },
							titleSuggestion: { thinking: 150, nonThinking: 50 },
							summarization: { thinking: 400, nonThinking: 200 },
							polishing: { thinking: 1200, nonThinking: 1000 },
							noteTemplate: { thinking: 600, nonThinking: 500 }
						};
						await this.plugin.saveSettings();
						// Refresh display to show updated values
						this.display();
						new Notice('Token limits reset to defaults');
					}));

			// Tag Suggestion Token Limits
			tokenLimitsContentEl.createEl('h4', { text: 'Tag Suggestion' });
			
			new Setting(tokenLimitsContentEl)
				.setName('Thinking Mode Tokens')
				.setDesc('Token limit for tag suggestions when thinking mode is enabled')
				.addSlider(slider => slider
					.setLimits(50, 1000, 50)
					.setValue(this.plugin.settings.tokenLimits.tagSuggestion.thinking)
					.setDynamicTooltip()
					.onChange(async (value) => {
						this.plugin.settings.tokenLimits.tagSuggestion.thinking = value;
						await this.plugin.saveSettings();
					}));

			new Setting(tokenLimitsContentEl)
				.setName('Non-Thinking Mode Tokens')
				.setDesc('Token limit for tag suggestions when thinking mode is disabled')
				.addSlider(slider => slider
					.setLimits(25, 500, 25)
					.setValue(this.plugin.settings.tokenLimits.tagSuggestion.nonThinking)
					.setDynamicTooltip()
					.onChange(async (value) => {
						this.plugin.settings.tokenLimits.tagSuggestion.nonThinking = value;
						await this.plugin.saveSettings();
					}));

			// Title Suggestion Token Limits
			tokenLimitsContentEl.createEl('h4', { text: 'Title Suggestion' });
			
			new Setting(tokenLimitsContentEl)
				.setName('Thinking Mode Tokens')
				.setDesc('Token limit for title suggestions when thinking mode is enabled')
				.addSlider(slider => slider
					.setLimits(50, 300, 25)
					.setValue(this.plugin.settings.tokenLimits.titleSuggestion.thinking)
					.setDynamicTooltip()
					.onChange(async (value) => {
						this.plugin.settings.tokenLimits.titleSuggestion.thinking = value;
						await this.plugin.saveSettings();
					}));

			new Setting(tokenLimitsContentEl)
				.setName('Non-Thinking Mode Tokens')
				.setDesc('Token limit for title suggestions when thinking mode is disabled')
				.addSlider(slider => slider
					.setLimits(25, 150, 25)
					.setValue(this.plugin.settings.tokenLimits.titleSuggestion.nonThinking)
					.setDynamicTooltip()
					.onChange(async (value) => {
						this.plugin.settings.tokenLimits.titleSuggestion.nonThinking = value;
						await this.plugin.saveSettings();
					}));

			// Summarization Token Limits
			tokenLimitsContentEl.createEl('h4', { text: 'Content Summarization' });
			
			new Setting(tokenLimitsContentEl)
				.setName('Thinking Mode Tokens')
				.setDesc('Token limit for content summarization when thinking mode is enabled')
				.addSlider(slider => slider
					.setLimits(100, 800, 50)
					.setValue(this.plugin.settings.tokenLimits.summarization.thinking)
					.setDynamicTooltip()
					.onChange(async (value) => {
						this.plugin.settings.tokenLimits.summarization.thinking = value;
						await this.plugin.saveSettings();
					}));

			new Setting(tokenLimitsContentEl)
				.setName('Non-Thinking Mode Tokens')
				.setDesc('Token limit for content summarization when thinking mode is disabled')
				.addSlider(slider => slider
					.setLimits(50, 400, 25)
					.setValue(this.plugin.settings.tokenLimits.summarization.nonThinking)
					.setDynamicTooltip()
					.onChange(async (value) => {
						this.plugin.settings.tokenLimits.summarization.nonThinking = value;
						await this.plugin.saveSettings();
					}));

			// Text Polishing Token Limits
			tokenLimitsContentEl.createEl('h4', { text: 'Text Polishing' });
			
			new Setting(tokenLimitsContentEl)
				.setName('Thinking Mode Tokens')
				.setDesc('Token limit for text polishing when thinking mode is enabled')
				.addSlider(slider => slider
					.setLimits(200, 2000, 100)
					.setValue(this.plugin.settings.tokenLimits.polishing.thinking)
					.setDynamicTooltip()
					.onChange(async (value) => {
						this.plugin.settings.tokenLimits.polishing.thinking = value;
						await this.plugin.saveSettings();
					}));

			new Setting(tokenLimitsContentEl)
				.setName('Non-Thinking Mode Tokens')
				.setDesc('Token limit for text polishing when thinking mode is disabled')
				.addSlider(slider => slider
					.setLimits(100, 1500, 100)
					.setValue(this.plugin.settings.tokenLimits.polishing.nonThinking)
					.setDynamicTooltip()
					.onChange(async (value) => {
						this.plugin.settings.tokenLimits.polishing.nonThinking = value;
						await this.plugin.saveSettings();
					}));

			// Note Template Token Limits
			tokenLimitsContentEl.createEl('h4', { text: 'Note Template Generation' });
			
			new Setting(tokenLimitsContentEl)
				.setName('Thinking Mode Tokens')
				.setDesc('Token limit for note template generation when thinking mode is enabled')
				.addSlider(slider => slider
					.setLimits(200, 1000, 50)
					.setValue(this.plugin.settings.tokenLimits.noteTemplate.thinking)
					.setDynamicTooltip()
					.onChange(async (value) => {
						this.plugin.settings.tokenLimits.noteTemplate.thinking = value;
						await this.plugin.saveSettings();
					}));

			new Setting(tokenLimitsContentEl)
				.setName('Non-Thinking Mode Tokens')
				.setDesc('Token limit for note template generation when thinking mode is disabled')
				.addSlider(slider => slider
					.setLimits(100, 800, 50)
					.setValue(this.plugin.settings.tokenLimits.noteTemplate.nonThinking)
					.setDynamicTooltip()
					.onChange(async (value) => {
						this.plugin.settings.tokenLimits.noteTemplate.nonThinking = value;
						await this.plugin.saveSettings();
					}));
		}

		containerEl.createEl('h3', { text: 'General Settings' });

		new Setting(containerEl)
			.setName('Auto-update Embeddings')
			.setDesc('Automatically update embeddings when files are saved')
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.autoUpdateEmbeddings)
				.onChange(async (value) => {
					this.plugin.settings.autoUpdateEmbeddings = value;
					await this.plugin.saveSettings();
				}));

		new Setting(containerEl)
			.setName('Max Similar Notes')
			.setDesc('Maximum number of similar notes to show (1-10)')
			.addSlider(slider => slider
				.setLimits(1, 10, 1)
				.setValue(this.plugin.settings.maxSimilarNotes)
				.setDynamicTooltip()
				.onChange(async (value) => {
					this.plugin.settings.maxSimilarNotes = value;
					await this.plugin.saveSettings();
				}));

		// Test connection button
		new Setting(containerEl)
			.setName('Test Connection')
			.setDesc(`Test connection to ${this.plugin.settings.activeProvider} provider`)
			.addButton(button => button
				.setButtonText('Test Connection')
				.setCta()
				.onClick(async () => {
					button.setButtonText('Testing...');
					button.setDisabled(true);
					try {
						const result = await this.plugin.aiService.testConnection();
						if (result.success) {
							new Notice(`✅ Connected to ${this.plugin.settings.activeProvider} successfully!`);
						} else {
							new Notice(`❌ Connection failed: ${result.message}`);
						}
					} catch (error) {
						new Notice(`❌ Connection error: ${error}`);
					} finally {
						button.setButtonText('Test Connection');
						button.setDisabled(false);
					}
				}));
	}
}
