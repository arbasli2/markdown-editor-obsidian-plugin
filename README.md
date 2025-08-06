# AI Markdown Assistant for Obsidian

An Obsidian plugin that brings AI-powered features to your markdown editing experience using Ollama.

## Features

### 🎯 Content Analysis & Enhancement
- **Suggest Tags**: Automatically generate relevant tags for your notes
- **Suggest Titles**: Get AI-generated title suggestions based on content  
- **Content Summarization**: Create concise summaries of your notes
- **Content Polishing**: Improve clarity and readability of your writing

### 🔍 Smart Note Discovery
- **Find Similar Notes**: Discover related notes using semantic similarity
- **Embeddings-based Search**: Uses vector embeddings to find conceptually similar content

### ⚡ Enhanced User Experience
- **Real-time Progress Feedback**: Visual progress indicators for long-running operations
- **Smart Button States**: Buttons show loading states and disable during processing
- **Detailed Progress Notices**: Enhanced notifications with progress bars for cache rebuilding
- **Emoji-enhanced Feedback**: Clear visual indicators for different operation states
- **Request Cancellation**: Cancel slow AI operations with dedicated cancel buttons and modals
- **Active Request Monitoring**: Track and manage multiple concurrent AI requests

## Prerequisites

- **Ollama**: You need to have [Ollama](https://ollama.ai/) installed and running
- **Required Models**: 
  - `phi4-mini` (for text generation)
  - `nomic-embed-text` (for embeddings)

## Installation

### Option 1: Manual Installation

1. **Download Plugin Files**: Copy `main.js`, `manifest.json`, and `styles.css` from the `release/` folder
2. **Install**: Place files in `<vault>/.obsidian/plugins/ai-markdown-assistant/`
3. **Enable**: Settings → Community Plugins → Enable "AI Markdown Assistant"

### Option 2: Development Build

```bash
git clone <repository>
cd obsidian
npm install
npm run build
```

Then copy files from `release/` to your vault's plugin directory.

## Configuration

### Initial Setup

1. **Open Settings**: Settings → AI Markdown Assistant
2. **Configure Ollama URL**: Default is `http://localhost:11434`
3. **Refresh Models**: Click "Refresh Models" to load available models from Ollama
4. **Select Models**: 
   - **Generation Model**: Choose model for text generation tasks
   - **Embedding Model**: Choose model for similarity search

### Model Management Features

#### Automatic Model Detection
- Plugin automatically queries Ollama for available models on startup
- Models are cached for 5 minutes to improve performance
- Manual refresh available via settings or command palette

#### Model Selection Options
- **Settings Tab**: Use dropdown menus to select from available models
- **Command Palette**: Use "Select Generation Model" or "Select Embedding Model" commands
- **Sidebar Panel**: Quick model selection buttons in the AI Assistant panel

#### Recommended Model Combinations

**Balanced Performance**:
- Generation: `phi4-mini`
- Embedding: `nomic-embed-text`

**High Quality**:
- Generation: `llama3.2`  
- Embedding: `mxbai-embed-large`

**Fast Performance**:
- Generation: `gemma2`
- Embedding: `all-minilm`

## Usage

### Command Palette
- `AI Assistant: Suggest Tags`
- `AI Assistant: Suggest Title`  
- `AI Assistant: Summarize Content`
- `AI Assistant: Polish Content`
- `AI Assistant: Find Similar Notes`

### Sidebar Panel
- Click the brain icon in the ribbon to open the AI Assistant panel
- Use buttons for quick access to AI features

### Content Detection
## Usage

### AI Sidebar

The plugin adds an AI Assistant sidebar with collapsible sections:

1. **🎯 Content Analysis**: Tag suggestions, titles, summaries, content polishing
2. **🔍 Smart Discovery**: Find similar notes
3. **✏️ Text Input**: Manual content entry for analysis
4. **⚙️ Cache Management**: Rebuild embeddings cache
5. **🤖 Model Management**: Switch between available models

### Progress Feedback

The plugin provides comprehensive feedback for long-running operations:

- **Loading States**: Buttons show progress icons and disable during processing
- **Progress Notices**: Persistent notifications show operation status
- **Enhanced Cache Rebuild**: Detailed progress bar with file count and current processing status
- **Success/Error Feedback**: Clear visual indicators for operation completion
- **Real-time Updates**: Live progress updates for operations that process multiple files

### Command Palette

All features are also available via Command Palette (Ctrl/Cmd + P):
- `AI Assistant: Suggest Tags`
- `AI Assistant: Suggest Title`
- `AI Assistant: Summarize Content`
- `AI Assistant: Polish Content`
- `AI Assistant: Find Similar Notes`

### Content Detection

The plugin automatically detects content from:
1. Selected text in the editor
2. Full content of the active note
3. Clipboard content (fallback)
4. Manual text input (last resort)

## Models Setup

Make sure you have the required models installed in Ollama:

```bash
ollama pull phi4-mini
ollama pull nomic-embed-text
```

## License

MIT License
- **Models**: At least one text generation model and one embedding model

### Recommended Models
- **Text Generation**: `phi4-mini`, `llama2`, `mistral`, `qwen2.5`
- **Embeddings**: `nomic-embed-text`, `mxbai-embed-large`, `all-minilm`

To install models in Ollama:
```bash
# For text generation (pick one)
ollama pull phi4-mini
ollama pull llama2

# For embeddings (pick one)  
ollama pull nomic-embed-text
ollama pull mxbai-embed-large
```

## Installation

### Manual Installation

1. Download the latest release files: `main.js`, `manifest.json`, `styles.css`
2. Create a folder `ai-markdown-assistant` in your vault's `.obsidian/plugins/` directory
3. Place the downloaded files in this folder
4. Reload Obsidian
5. Enable the plugin in Settings → Community plugins

### Building from Source

1. Clone this repository
2. `npm install` to install dependencies
3. `npm run build` to build the plugin
4. Copy `main.js`, `manifest.json`, `styles.css` to your vault plugins folder

## Usage

### Getting Started

1. **Start Ollama**: Make sure Ollama is running (`ollama serve`)
2. **Open AI Assistant**: Click the brain icon in the sidebar or use the command palette
3. **Configure Models**: Go to plugin settings to set your preferred models
4. **Test Connection**: Use the "Test Connection" button in settings

### Using AI Features

#### From the Sidebar
- Open the AI Assistant panel from the right sidebar
- Click any action button to apply AI features to your current note

#### From Commands
- Use Ctrl/Cmd + P to open command palette
- Search for "AI Markdown Assistant" commands
- Select the desired action

#### Available Commands
- `AI Markdown Assistant: Suggest Tags`
- `AI Markdown Assistant: Suggest Title`  
- `AI Markdown Assistant: Summarize Content`
- `AI Markdown Assistant: Polish Content`
- `AI Markdown Assistant: Find Similar Notes`
- `AI Markdown Assistant: Rebuild Embeddings Cache`
- `AI Markdown Assistant: Refresh Available Models`
- `AI Markdown Assistant: Select Generation Model`
- `AI Markdown Assistant: Select Embedding Model`
- `AI Markdown Assistant: Cancel All AI Requests`

### Request Cancellation

All AI operations can be cancelled if they're taking too long:

#### Individual Request Cancellation
- Each AI operation shows a modal with a "Cancel" button
- Click "Cancel" to immediately abort the current request
- Modal automatically closes when operation completes

#### Cancel All Requests
- Use the "Cancel All AI Requests" command from the palette
- Or use the "Cancel All" button in the AI Assistant sidebar
- Cancels all currently active AI operations at once
- Real-time status display shows active request count

### Similar Notes Feature

The similar notes feature uses AI embeddings to find conceptually related notes:

1. Open a note with content
2. Use "Find Similar Notes" command or sidebar button
3. Click on any similar note to open it
4. Similarity percentages help you understand relevance

### Cache Management

The plugin creates `.obsidian/plugins/ai-markdown-assistant` folders in your vault to store:
- **Embeddings cache**: Vector representations of your notes
- **Plugin settings**: Global AI model preferences and configuration

#### Automatic Cache Updates (New!)
By default, the plugin automatically maintains the embeddings cache:
- ✅ **File Modified**: Cache updates when you save files
- ✅ **File Deleted**: Cache entries removed when files are deleted  
- ✅ **File Renamed**: Cache keys updated when files are moved/renamed
- ⚡ **Smart Batching**: Multiple rapid changes are processed efficiently

#### Manual Cache Management
Use "Rebuild Embeddings Cache" to refresh all embeddings when:
- Switching embedding models
- Adding many new notes
- Experiencing inconsistent results
- Recovering from cache corruption

**Note**: You can disable automatic updates in plugin settings if you prefer manual cache control.

## Configuration

### Plugin Settings

- **Ollama URL**: The URL where Ollama is running (default: http://localhost:11434)
- **Generation Model**: Model for text generation tasks
- **Embedding Model**: Model for creating embeddings  
- **Auto-update Embeddings**: Update embeddings when files are saved
- **Max Similar Notes**: Number of similar notes to show (1-10)
- **Streaming Batch Size**: Number of chunks to batch together for smoother UI updates (default: 5)

### Per-Vault Settings

Each vault automatically stores its own:
- Preferred AI models
- Embeddings cache
- UI panel states

This allows different projects to use different models and maintains separate caches.

## Troubleshooting

### Common Issues

**"Ollama Not Available"**
- Ensure Ollama is installed and running
- Check the Ollama URL in plugin settings
- Try the "Test Connection" button

**"No similar notes found"** 
- Make sure you have multiple markdown files in your vault
- Try rebuilding the embeddings cache
- Check that your embedding model is working

**Slow performance**
- Consider using smaller/faster models
- Adjust streaming batch size (lower = more responsive, higher = more efficient)
- Disable auto-embedding updates for large vaults
- Rebuild cache during off-peak times

**Streaming performance issues**
- **Choppy/stuttering text**: Increase streaming batch size in settings
- **Compare with Ollama CLI**: Plugin streaming should now match CLI speed with optimizations

**Models not found**
- Run `ollama list` to see available models
- Pull models with `ollama pull <model-name>`
- Update model names in plugin settings

### Getting Help

- Check Ollama logs: `ollama logs`
- Enable Obsidian debug mode for detailed plugin logs
- Verify models are working: `ollama run <model-name>`

## Privacy & Data

- All processing happens locally through Ollama
- No data is sent to external services
- Embeddings are stored locally in `.obsidian/plugins/ai-markdown-assistant` folders
- Cache files travel with your vault

## Contributing

Contributions are welcome! Please:

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Test thoroughly
5. Submit a pull request

## License

MIT License - see LICENSE file for details.

## Acknowledgments

- Built on the [Obsidian Plugin API](https://docs.obsidian.md/)
- Powered by [Ollama](https://ollama.ai/) for local AI processing
- Inspired by the need for privacy-focused AI tools
