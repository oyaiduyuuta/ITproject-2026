import 'dotenv/config';
import httpServer from './src/server';

const port = Number(process.env.PORT) || 3000;

if (!process.env.VERCEL) {
  httpServer.listen(port, (): void => {
    console.log(`Server started: http://localhost:${port}`);
  });
}

export default httpServer;
