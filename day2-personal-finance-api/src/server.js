import { createApp } from './app.js';

const PORT = Number(process.env.PORT) || 3003;
const app = createApp();

app.listen(PORT, () => {
  console.log(`Personal Finance API listening on http://localhost:${PORT}`);
});
