import dgram from "node:dgram";

// Discovery advertises only the HTTP service, never pairing codes or library paths.
// The library API still requires the normal device pairing cookie.
export async function startDiscovery({
  getPort,
  port = 9526,
  host = "0.0.0.0",
  onWarning = console.warn,
}) {
  const socket = dgram.createSocket("udp4");
  let closed = false,
    listening = false;
  const seen = new Map();
  socket.on("message", (packet, remote) => {
    if (closed || packet.length > 256 || packet.length < 20) return;
    let input;
    try {
      input = JSON.parse(packet.toString("utf8"));
    } catch {
      return;
    }
    if (!input || input.service !== "yingyu-discover" || input.version !== 1)
      return;
    const now = Date.now();
    if (now - (seen.get(remote.address) || 0) < 500) return;
    seen.delete(remote.address);
    seen.set(remote.address, now);
    while (seen.size > 256) seen.delete(seen.keys().next().value);
    const response = Buffer.from(
      JSON.stringify({
        service: "yingyu-local-cinema",
        version: 1,
        port: getPort(),
        name: "映屿",
      }),
    );
    socket.send(response, remote.port, remote.address, () => {});
  });
  const ready = await new Promise((resolve) => {
    const fail = (error) => {
      onWarning(
        `局域网自动发现不可用，仍可手动输入地址连接（${error.code || error.message}）`,
      );
      resolve(false);
    };
    socket.once("error", fail);
    socket.bind(port, host, () => {
      socket.removeListener("error", fail);
      listening = true;
      socket.unref();
      resolve(true);
    });
  });
  socket.on("error", (error) => {
    if (!closed)
      onWarning(`局域网自动发现出错：${error.code || error.message}`);
  });
  if (!ready) {
    try {
      socket.close();
    } catch {}
    closed = true;
  }
  return {
    get port() {
      return ready && !closed ? socket.address().port : null;
    },
    close: async () => {
      if (closed) return;
      closed = true;
      seen.clear();
      if (listening)
        await new Promise((resolve) => {
          try {
            socket.close(resolve);
          } catch {
            resolve();
          }
        });
    },
  };
}
