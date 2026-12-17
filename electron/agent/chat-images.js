// Keep binary output out of the text transcript and follow-up suggestion prompts.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { logger } = require('../logger');

function imagePath(id) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error('Invalid chat image reference.');
  return path.join(require('electron').app.getPath('userData'), 'chat-images', id + '.png');
}

function saveChatImage(data) {
  const id = crypto.randomUUID();
  const file = imagePath(id);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from(data, 'base64'), { flag: 'wx' });
    logger.info('chat.image', 'A generated image was saved with the chat.', { file });
    return '\n\n![Generated image](chat-images/' + id + '.png)\n\n';
  } catch (error) {
    logger.error('chat.image', 'The generated image could not be saved.', { error: error.message });
    return '\n\nThe generated image could not be saved.\n\n';
  }
}

async function loadChatImage(id) {
  const image = await fs.promises.readFile(imagePath(id), 'base64');
  logger.info('chat.image', 'Loaded a generated image from this computer.', { id });
  return 'data:image/png;base64,' + image;
}
module.exports = { saveChatImage, loadChatImage };
