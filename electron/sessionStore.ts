import fs from 'fs';
import path from 'path';
import type { PersistedSession } from './types';

export class SessionStore {
  private readonly filePath: string;

  constructor(userDataDir: string) {
    this.filePath = path.join(userDataDir, 'typeflow-session.json');
  }

  public load(): PersistedSession | null {
    try {
      if (!fs.existsSync(this.filePath)) {
        return null;
      }
      const raw = fs.readFileSync(this.filePath, 'utf8');
      return JSON.parse(raw) as PersistedSession;
    } catch {
      return null;
    }
  }

  public save(session: PersistedSession): void {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(this.filePath, JSON.stringify(session, null, 2), 'utf8');
  }

  public clear(): void {
    try {
      if (fs.existsSync(this.filePath)) {
        fs.unlinkSync(this.filePath);
      }
    } catch {
      // Ignore cleanup errors
    }
  }
}
