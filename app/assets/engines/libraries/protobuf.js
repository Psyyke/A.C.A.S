export function fields(bytes) {
    const result = [];
    let offset = 0;
    const varint = () => {
        const start = offset;
        let value = 0, scale = 1;
        for(let i = 0; i < 10; i++) {
            if(offset >= bytes.length) throw new Error('Truncated protobuf integer.');
            const byte = bytes[offset++];
            value += (byte & 127) * scale;
            if(!(byte & 128)) {
                if(!Number.isSafeInteger(value)) {
                    let exact = 0n;
                    for(let j = start; j < offset; j++)
                        exact |= BigInt(bytes[j] & 127) << BigInt((j - start) * 7);
                    value = Number(BigInt.asIntN(64, exact));
                    if(!Number.isSafeInteger(value)) throw new Error('Protobuf integer exceeds safe limits.');
                }
                return value;
            }
            scale *= 128;
        }
        throw new Error('Unsupported protobuf integer.');
    };
    while(offset < bytes.length) {
        const start = offset, tag = varint(), id = Math.floor(tag / 8), wire = tag & 7;
        if(!id) throw new Error('Invalid protobuf field.');
        let value;
        if(wire === 0) value = varint();
        else {
            const length = wire === 2 ? varint() : wire === 5 ? 4 : wire === 1 ? 8 : -1;
            if(length < 0 || offset + length > bytes.length) throw new Error('Invalid protobuf field length or encoding.');
            value = bytes.subarray(offset, offset + length);
            offset += length;
        }
        result.push({ id, wire, value, raw: bytes.subarray(start, offset) });
    }
    return result;
}

function integer(value) {
    const bytes = [];
    do { const byte = value % 128; value = Math.floor(value / 128); bytes.push(byte | (value ? 128 : 0)); } while(value);
    return Uint8Array.from(bytes);
}
export function join(parts) {
    const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let offset = 0;
    for(const part of parts) { result.set(part, offset); offset += part.length; }
    return result;
}
export function field(id, value, wire = 2) {
    return join([integer(id * 8 + wire), ...(wire === 2 ? [integer(value.length)] : []),
        wire === 0 ? integer(value) : value]);
}
export function replace(bytes, replacements) {
    const remaining = new Map(replacements);
    return join([...fields(bytes).flatMap(item => {
        if(!remaining.has(item.id)) return [item.raw];
        const value = remaining.get(item.id);
        remaining.delete(item.id);
        return value === null ? [] : [value];
    }), ...remaining.values()].filter(Boolean));
}
export const get = (bytes, id) => fields(bytes).find(item => item.id === id)?.value;
