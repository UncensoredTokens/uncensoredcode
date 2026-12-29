const layers: symbol[] = [];

export function pushEscapeLayer(id: symbol): void {
  layers.push(id);
}

export function popEscapeLayer(id: symbol): void {
  const index = layers.lastIndexOf(id);
  if (index !== -1) layers.splice(index, 1);
}

export function isTopEscapeLayer(id: symbol): boolean {
  return layers.length > 0 && layers[layers.length - 1] === id;
}
