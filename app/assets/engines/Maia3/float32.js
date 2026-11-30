import { fields, field, get, join, replace } from '../libraries/protobuf.js';

const decoder = new TextDecoder();
const text = value => decoder.decode(value);
const float32 = values => new Uint8Array(values.buffer, values.byteOffset, values.byteLength);

export function halfToFloat(bits) {
    const sign = bits & 0x8000 ? -1 : 1, exponent = (bits >> 10) & 31, fraction = bits & 1023;
    return sign * (exponent === 31 ? fraction ? NaN : Infinity
        : exponent ? 2 ** (exponent - 15) * (1 + fraction / 1024) : 2 ** -14 * fraction / 1024);
}

function floatTensor(bytes) {
    if(get(bytes, 2) !== 10) return bytes;
    const raw = get(bytes, 9);
    if(!raw || raw.length % 2) throw new Error('Unsupported Maia 3 float16 tensor encoding.');
    const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    const values = Float32Array.from({ length: raw.length / 2 }, (_, i) => halfToFloat(view.getUint16(i * 2, true)));
    if(values.some(value => !Number.isFinite(value))) throw new Error('Maia 3 contains non-finite model weights.');
    return replace(bytes, new Map([[2, field(2, 1, 0)], [9, field(9, float32(values))]]));
}

function floatValueInfo(bytes) {
    const type = get(bytes, 2), tensor = type && get(type, 1);
    if(!tensor || get(tensor, 1) !== 10) return bytes;
    return replace(bytes, new Map([[2, field(2, replace(type,
        new Map([[1, field(1, replace(tensor, new Map([[1, field(1, 1, 0)]])))]])))]]));
}

export function float32Maia3(bytes) {
    const graph = get(bytes, 7);
    if(!graph) throw new Error('Maia 3 model has no ONNX graph.');
    const converted = fields(graph).map(item => {
        if(item.id === 5) return field(5, floatTensor(item.value));
        if([11, 12, 13].includes(item.id)) return field(item.id, floatValueInfo(item.value));
        if(item.id !== 1) return item.raw;
        return field(1, join(fields(item.value).map(part => {
            if(part.id !== 5) return part.raw;
            let attribute = part.value;
            if(text(get(attribute, 1)) === 'to' && get(attribute, 3) === 10)
                attribute = replace(attribute, new Map([[3, field(3, 1, 0)]]));
            if(get(attribute, 5))
                attribute = replace(attribute, new Map([[5, field(5, floatTensor(get(attribute, 5)))]]));
            return field(5, attribute);
        })));
    });
    return replace(bytes, new Map([[7, field(7, join(converted))]]));
}
