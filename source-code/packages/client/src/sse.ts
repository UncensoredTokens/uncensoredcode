export interface SseMessage {
  event: string;
  data: string;
  id?: string;
  retry?: number;
}

export class SseParser {
  private buffer = "";
  private dataLines: string[] = [];
  private eventName = "";
  private lastId: string | undefined;
  private lastRetry: number | undefined;
  private started = false;

  feed(chunk: string): SseMessage[] {
    const messages: SseMessage[] = [];
    if (!chunk) return messages;
    let text = chunk;
    if (!this.started) {
      this.started = true;
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    }
    this.buffer += text;
    for (;;) {
      const line = this.takeLine(false);
      if (line === undefined) break;
      const message = this.processLine(line);
      if (message) messages.push(message);
    }
    return messages;
  }

  end(): SseMessage[] {
    const messages: SseMessage[] = [];
    this.buffer += "";
    const line = this.takeLine(true);
    if (line !== undefined) {
      const message = this.processLine(line);
      if (message) messages.push(message);
    }
    this.buffer = "";
    this.dataLines = [];
    this.eventName = "";
    return messages;
  }

  private takeLine(eof: boolean): string | undefined {
    const buf = this.buffer;
    if (buf.length === 0) return undefined;
    for (let i = 0; i < buf.length; i++) {
      const ch = buf.charCodeAt(i);
      if (ch === 0x0a) {
        const line = buf.slice(0, i);
        this.buffer = buf.slice(i + 1);
        return line;
      }
      if (ch === 0x0d) {
        if (i === buf.length - 1 && !eof) return undefined;
        const line = buf.slice(0, i);
        const skip = buf.charCodeAt(i + 1) === 0x0a ? 2 : 1;
        this.buffer = buf.slice(i + skip);
        return line;
      }
    }
    if (eof) {
      const line = buf;
      this.buffer = "";
      return line;
    }
    return undefined;
  }

  private processLine(line: string): SseMessage | undefined {
    if (line === "") {
      const data = this.dataLines;
      const event = this.eventName;
      this.dataLines = [];
      this.eventName = "";
      if (data.length === 0) return undefined;
      const message: SseMessage = { event: event || "message", data: data.join("\n") };
      if (this.lastId !== undefined) message.id = this.lastId;
      if (this.lastRetry !== undefined) message.retry = this.lastRetry;
      return message;
    }
    if (line.startsWith(":")) return undefined;
    const colon = line.indexOf(":");
    let field: string;
    let value: string;
    if (colon === -1) {
      field = line;
      value = "";
    } else {
      field = line.slice(0, colon);
      value = line.slice(colon + 1);
      if (value.startsWith(" ")) value = value.slice(1);
    }
    switch (field) {
      case "data":
        this.dataLines.push(value);
        break;
      case "event":
        this.eventName = value;
        break;
      case "id":
        if (!value.includes("\0")) this.lastId = value;
        break;
      case "retry":
        if (/^\d+$/.test(value)) this.lastRetry = Number(value);
        break;
      default:
        break;
    }
    return undefined;
  }
}
