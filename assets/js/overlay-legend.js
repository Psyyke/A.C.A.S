document.querySelectorAll('[data-overlay-icon]').forEach(element => {
    const svg = ScreenOverlayArt.createIcon(document, element.dataset.overlayIcon);
    svg.setAttribute('aria-hidden', 'true');
    element.replaceChildren(svg);
});
