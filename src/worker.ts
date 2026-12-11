import { httpServerHandler } from 'cloudflare:node';
import { createApp } from './app.js';

const PORT = 3000;
const app = createApp();
app.listen(PORT);

export default httpServerHandler({ port: PORT });
