const boardIntroHash = (x, y) => ((Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263)) >>> 0) / 4294967296;

class BoardIntro {
    constructor(board) {
        this.board = board;
        this.generation = 0;
    }

    start(result = null, highlight = null) {
        if(this.result && this.canvas) return;
        const pieces = [];
        if(result) {
            if(this.resultId === result.id) return;
            this.resultId = result.id;
        } else {
            if(this.introId === highlight?.boardIntro) return;
            const ranks = highlight?.positionId?.split(' ')[0].split('/');
            const [columns, rows] = highlight?.dimensions || [];
            const valid = ranks?.length === rows && ranks.every((rank, row) => {
                const tokens = rank.match(/\d+|[a-z]/gi) || [];
                let column = 0;
                for(const token of tokens) {
                    if(/^\d/.test(token)) {
                        if(Number(token) < 1) return false;
                        column += Number(token);
                    } else pieces.push([column++, row]);
                }
                return tokens.join('') === rank && column === columns;
            });
            if(!valid) {
                console.error('Cannot highlight board pieces: invalid board position.');
                return;
            }
            this.introId = highlight.boardIntro;
        }
        this.cancel();
        this.result = result;
        this.highlight = result ? null : { pieces, dimensions: highlight.dimensions, orientation: highlight.orientation };
        const resultRect = result ? this.board.getBoundingClientRect() : null;
        const generation = ++this.generation;
        const ready = result ? document.fonts.load('800 100px Rubik') : Promise.resolve();
        ready.then(() => {
            if(generation !== this.generation) return;
            const rect = resultRect || this.board.getBoundingClientRect();
            if(!rect.width || !rect.height) { this.cancel(); return; }
            const canvas = this.canvas = document.createElement('canvas');
            canvas.id = 'board-intro';
            canvas.setAttribute('aria-hidden', 'true');
            this.ctx = canvas.getContext('2d');
            this.fit(rect);
            if(this.result) {
                Object.assign(canvas.style, {
                    inset: 'auto', left: `${rect.left}px`, top: `${rect.top}px`,
                    width: `${rect.width}px`, height: `${rect.height}px`
                });
                document.body.appendChild(canvas);
            } else this.board.appendChild(canvas);
            this.started = performance.now();
            this.draw(this.started);
        }, error => {
            if(generation === this.generation) {
                console.error('Cannot start the board animation:', error);
                this.cancel();
            }
        });
    }

    fit(rect) {
        this.rect = rect;
        this.scale = devicePixelRatio;
        const { canvas } = this;
        canvas.width = Math.round(rect.width * this.scale);
        canvas.height = Math.round(rect.height * this.scale);
        this.cell = Math.max(3, Math.round(Math.min(rect.width, rect.height) / 150)) * this.scale;
        this.cols = Math.ceil(canvas.width / this.cell);
        this.rows = Math.ceil(canvas.height / this.cell);
        if(this.result) {
            const mask = document.createElement('canvas');
            mask.width = this.cols; mask.height = this.rows;
            const ink = mask.getContext('2d');
            const size = Math.min(canvas.width, canvas.height) / this.cell * 0.4;
            ink.translate(canvas.width / this.cell / 2, canvas.height / this.cell / 2);
            ink.scale(size / 100, size / 100);
            ink.translate(-50, -50);
            if(this.result.kind === 'win') {
                ink.fill(new Path2D('M50 89C38 79 7 57 7 33C7 7 36 3 50 22C64 3 93 7 93 33C93 57 62 79 50 89Z'));
            } else {
                ink.fill(new Path2D('M25 67C2 59 8 18 29 10C42 5 58 5 71 10C92 18 98 59 75 67V88Q50 98 25 88Z'));
                ink.globalCompositeOperation = 'destination-out';
                ink.fill(new Path2D('M25 36C12 36 18 59 32 57C45 56 41 36 25 36ZM75 36C59 36 55 56 68 57C82 59 88 36 75 36ZM50 56L41 69H59ZM36 79H42V95H36ZM47 79H53V96H47ZM58 79H64V95H58Z'));
            }
            this.mask = ink.getImageData(0, 0, this.cols, this.rows).data;
        } else {
            const { pieces, dimensions, orientation } = this.highlight;
            const sprite = document.createElement('canvas');
            sprite.width = canvas.width; sprite.height = canvas.height;
            const ink = sprite.getContext('2d', { willReadFrequently: true });
            const width = canvas.width / dimensions[0], height = canvas.height / dimensions[1];
            const pixel = Math.max(1, Math.round(this.scale * 2));
            const snap = value => Math.round(value / pixel) * pixel;
            const thickness = Math.max(pixel, snap(Math.min(width, height) * 0.035));
            const border = pixel;
            const lengthX = snap(width * 0.22), lengthY = snap(height * 0.22);
            const size = Math.max(pixel, snap(this.scale * 5));
            const groups = [];
            for(const [column, row] of pieces) {
                if(lengthX < thickness || lengthY < thickness) continue;
                const cx = (orientation === 'b' ? dimensions[0] - column - 0.5 : column + 0.5) * width;
                const cy = (orientation === 'b' ? dimensions[1] - row - 0.5 : row + 0.5) * height;
                const left = snap(cx - width * 0.38), right = snap(cx + width * 0.38);
                const top = snap(cy - height * 0.38), bottom = snap(cy + height * 0.38);
                for(const east of [false, true]) for(const south of [false, true]) {
                    const x = east ? right - thickness : left, y = south ? bottom - thickness : top;
                    const hx = east ? right - lengthX : left, vy = south ? bottom - lengthY : top;
                    ink.fillStyle = '#71a7b8';
                    ink.fillRect(hx - border, y - border, lengthX + border * 2, thickness + border * 2);
                    ink.fillRect(x - border, vy - border, thickness + border * 2, lengthY + border * 2);
                    ink.fillStyle = '#b6d8e2';
                    ink.fillRect(hx, y, lengthX, thickness);
                    ink.fillRect(x, vy, thickness, lengthY);
                }
                const x = Math.round(cx - width / 2), y = Math.round(cy - height / 2);
                const w = Math.round(cx + width / 2) - x, h = Math.round(cy + height / 2) - y;
                const pixels = ink.getImageData(x, y, w, h).data, fragments = [];
                for(let sy = 0; sy < h; sy += size) for(let sx = 0; sx < w; sx += size) {
                    const fw = Math.min(size, w - sx), fh = Math.min(size, h - sy);
                    let painted = false;
                    for(let py = 0; py < fh && !painted; py++) for(let px = 0; px < fw; px++) {
                        if(!pixels[((sy + py) * w + sx + px) * 4 + 3]) continue;
                        painted = true;
                        break;
                    }
                    if(painted) {
                        const fx = x + sx, fy = y + sy;
                        const east = fx + fw / 2 >= cx, south = fy + fh / 2 >= cy;
                        const cornerX = east ? right : left, cornerY = south ? bottom : top;
                        const along = Math.min(1, Math.hypot((fx + fw / 2 - cornerX) / lengthX,
                            (fy + fh / 2 - cornerY) / lengthY));
                        fragments.push({ x: fx, y: fy, width: fw, height: fh,
                            delay: along * 0.3 + boardIntroHash(fx, fy) * 0.015,
                            heading: Math.atan2(south ? 1 : -1, east ? 1 : -1),
                            orbit: (Math.atan2(fy + fh / 2 - cy, fx + fw / 2 - cx) / (Math.PI * 2) + 1) % 1,
                            reach: Math.min(w, h) * 0.08 * (0.7 + along * 0.3) });
                    }
                }
                const seed = boardIntroHash(column, row);
                groups.push({ x, y, width: w, height: h, fragments,
                    delay: seed * 0.04, curl: (seed < 0.5 ? -1 : 1) * (0.6 + seed * 0.3) });
            }
            this.highlight.sprite = sprite;
            this.highlight.groups = groups;
        }
        const tile = document.createElement('canvas');
        tile.width = tile.height = 4;
        const pixels = tile.getContext('2d');
        for(let y = 0; y < 4; y++) for(let x = 0; x < 4; x++)
            if((x + y) % 2 || x % 2) pixels.fillRect(x, y, 1, 1);
        this.coverage = this.ctx.createPattern(tile, 'repeat');
    }

    draw(now) {
        const { canvas, ctx } = this;
        if(!canvas) return;
        const rect = this.result ? this.rect : this.board.getBoundingClientRect(), elapsed = now - this.started;
        if(elapsed >= (this.result ? 2400 : 1500) || !rect.width || !rect.height) { this.cancel(); return; }
        if(rect.width !== this.rect.width || rect.height !== this.rect.height || devicePixelRatio !== this.scale)
            this.fit(rect);
        const { cell, cols, rows } = this;
        const smooth = (a, b, value) => {
            const t = Math.max(0, Math.min(1, (value - a) / (b - a)));
            return t * t * (3 - 2 * t);
        };
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        if(!this.result) {
            const { sprite, groups } = this.highlight;
            const time = elapsed / 1500;
            const phase = Math.sin(time * Math.PI);
            const flow = time + 0.08 * Math.sin(time * Math.PI * 2);
            ctx.imageSmoothingEnabled = false;
            for(const group of groups) {
                const head = (flow * 1.4 + group.delay * 6) % 1;
                ctx.save();
                ctx.beginPath();
                ctx.rect(group.x, group.y, group.width, group.height);
                ctx.clip();
                for(const fragment of group.fragments) {
                    const { x, y, width, height, heading, reach } = fragment;
                    const delay = fragment.delay + group.delay;
                    if(phase <= delay) continue;
                    const settled = smooth(delay, 1, phase), unsettled = 1 - settled;
                    const growth = smooth(delay, Math.min(1, delay + 0.18), phase);
                    const fw = Math.round(width * growth), fh = Math.round(height * growth);
                    if(fw < Math.min(width, 2 * this.scale) || fh < Math.min(height, 2 * this.scale)) continue;
                    const angle = heading + unsettled * group.curl;
                    const bend = Math.sin(unsettled * Math.PI) * group.curl * reach * 0.25;
                    const dx = Math.round(x + (width - fw) / 2 + Math.cos(angle) * unsettled * reach - Math.sin(heading) * bend);
                    const dy = Math.round(y + (height - fh) / 2 + Math.sin(angle) * unsettled * reach + Math.cos(heading) * bend);
                    ctx.drawImage(sprite, x, y, width, height, dx, dy, fw, fh);
                    const distance = Math.abs(fragment.orbit - head);
                    const glint = (1 - smooth(0, 0.2, Math.min(distance, 1 - distance))) * phase * 0.7;
                    if(glint > 0) {
                        // Source-atop changes color without introducing translucent pixels.
                        ctx.globalCompositeOperation = 'source-atop';
                        ctx.fillStyle = `rgba(231, 246, 250, ${glint})`;
                        ctx.fillRect(dx, dy, fw, fh);
                        ctx.globalCompositeOperation = 'source-over';
                    }
                }
                ctx.restore();
            }
        } else for(let y = 0; y < rows; y++) for(let x = 0; x < cols; x++) {
            const hash = boardIntroHash(x, y);
            if(this.mask[(y * cols + x) * 4 + 3] < 96) continue;
            const presence = Math.min(smooth(0, 650, elapsed), 1 - smooth(1750, 2400, elapsed));
            if(hash >= presence) continue;
            ctx.fillStyle = this.result.kind === 'win' ? hash > 0.75 ? '#ffc1d1' : '#f66894'
                : hash > 0.75 ? '#ffffff' : '#dfd6ed';
            const drift = Math.round((1 - presence) * (hash - 0.5) * 40 * this.scale);
            ctx.fillRect(Math.round(x * cell) + drift, Math.round(y * cell) + drift,
                Math.round((x + 1) * cell) - Math.round(x * cell),
                Math.round((y + 1) * cell) - Math.round(y * cell));
        }
        // All animation pixels stay solid or clear.
        ctx.globalCompositeOperation = 'destination-in';
        ctx.fillStyle = this.coverage;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.globalCompositeOperation = 'source-over';
        this.frame = requestAnimationFrame(time => this.draw(time));
    }

    cancel() {
        this.generation++;
        cancelAnimationFrame(this.frame);
        this.canvas?.remove();
        this.canvas = null;
        this.highlight = null;
        if(this.result) window.screenOverlay?.resultFinished?.(this.result.id);
        this.result = null;
    }
}
