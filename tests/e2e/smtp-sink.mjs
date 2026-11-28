// A tiny SMTP server for tests: accepts any message and keeps it (plain SMTP, no auth, no TLS).
import net from "node:net";

export async function smtpSink() {
  const messages = [];
  const server = net.createServer((sock) => {
    let data = false, buf = "", msg = { from: "", to: [], body: "" };
    const say = (s) => sock.write(s + "\r\n");
    say("220 sink ESMTP");
    sock.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      let i;
      while ((i = buf.indexOf("\r\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (data) {
          if (line === ".") { data = false; messages.push(msg); msg = { from: "", to: [], body: "" }; say("250 OK queued"); }
          else msg.body += (line.startsWith("..") ? line.slice(1) : line) + "\n";
          continue;
        }
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === "EHLO" || cmd === "HELO") say("250 sink");
        else if (cmd === "MAIL") { msg.from = line; say("250 OK"); }
        else if (cmd === "RCPT") { msg.to.push(line); say("250 OK"); }
        else if (cmd === "DATA") { data = true; say("354 go ahead"); }
        else if (cmd === "QUIT") { say("221 bye"); sock.end(); }
        else say("250 OK");
      }
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { port: server.address().port, messages, close: () => server.close() };
}
