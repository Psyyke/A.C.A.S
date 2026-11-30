// Nested setTimeout(0) waits at least 4 ms, which left long fits mostly idle.
// This yields only after a short slice of work and uses an unclamped message task.
let lastYield = performance.now();

export function yieldTask() {
    if(performance.now() - lastYield < 12) return Promise.resolve();
    return new Promise(resolve => {
        const done = () => { lastYield = performance.now(); resolve(); };
        if(typeof MessageChannel !== 'function') { setTimeout(done, 0); return; }
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = () => { port1.close(); done(); };
        port2.postMessage(0);
    });
}
