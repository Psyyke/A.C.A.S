document.currentScript.insertAdjacentHTML('beforebegin', `<div class="floaty-wrapper dynamic-settings-editor">
	<dialog id="dynamic-settings-floaty" class="dynamic-settings-floaty">
		<div class="floaty-container">
			<section class="floaty-header">
				<div class="title"><h1>Dynamic Settings</h1><p>Shape settings as the game changes</p></div>
				<div class="floaty-buttons"><button class="floaty-close-btn acas-fancy-button" type="button" aria-label="Close graph editor"><img class="app-emoji-icon" src="assets/images/icons/floppy.svg" alt="" aria-hidden="true"></button></div>
			</section>
			<section class="floaty-body dynamic-settings-body">
				<div id="dynamic-variable-control" class="dynamic-variable-control tabs-input">
					<div id="dynamic-variable-select" class="dynamic-variable-tabs tabs-list-container" role="tablist" aria-label="Graph variable">
						<button id="dynamic-tab-pieceCount" class="tab-item selected-tab-item" type="button" role="tab" data-variable="pieceCount" aria-selected="true" aria-controls="dynamic-graph-panel"><span>Piece Count</span></button>
						<button id="dynamic-tab-moveNumber" class="tab-item" type="button" role="tab" data-variable="moveNumber" aria-selected="false" aria-controls="dynamic-graph-panel" tabindex="-1"><span>Move Number</span></button>
						<button id="dynamic-tab-evaluation" class="tab-item" type="button" role="tab" data-variable="evaluation" title="Your advantage: negative means losing, zero means equal, positive means winning. Uses the latest completed primary evaluation." aria-selected="false" aria-controls="dynamic-graph-panel" tabindex="-1"><span>Evaluation</span></button>
					</div>
					<select id="dynamic-variable-compact" aria-label="Graph variable" aria-controls="dynamic-graph-panel" hidden><button><selectedcontent></selectedcontent></button><option value="pieceCount">Piece Count</option><option value="moveNumber">Move Number</option><option value="evaluation">Evaluation</option></select>
				</div>
				<div id="dynamic-graph-panel" class="dynamic-graph-panel" role="tabpanel" aria-labelledby="dynamic-tab-pieceCount">
					<div class="dynamic-settings-toolbar dynamic-graph-toolbar">
						<label class="dynamic-setting-picker"><select id="dynamic-add-setting" aria-label="Setting to view and edit" aria-controls="dynamic-graph-panel"><button><selectedcontent></selectedcontent></button></select></label>
						<button id="dynamic-add-line" type="button">＋ Line</button>
						<button id="dynamic-delete-line" type="button" disabled>Remove line</button>
						<span class="dynamic-toolbar-separator" aria-hidden="true"></span>
						<button id="dynamic-add-point" type="button">＋ Point</button>
						<button id="dynamic-delete-point" type="button" disabled>Delete point</button>
						<label class="dynamic-axis-control"><span class="dynamic-field-label">Curve</span><select id="dynamic-interpolation" aria-label="Selected line curve interpolation" aria-describedby="dynamic-interpolation-status" disabled><button><selectedcontent></selectedcontent></button><option value="" disabled>Select line</option><option value="step">Step</option><option value="linear">Linear</option><option value="smooth">Smooth</option></select><svg id="dynamic-interpolation-lock" viewBox="0 0 20 20" width="14" height="14" aria-hidden="true" hidden><path d="M6 8V5a4 4 0 0 1 8 0v3M4 8h12v9H4z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg><span id="dynamic-interpolation-status" class="dynamic-sr-only">Select a line to edit its curve.</span></label>
						<button id="dynamic-zoom-out" class="dynamic-graph-icon-button" type="button" aria-label="Zoom out"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><path d="M4 12h16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg></button>
						<button id="dynamic-zoom-in" class="dynamic-graph-icon-button" type="button" aria-label="Zoom in"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><path d="M4 12h16M12 4v16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg></button>
						<button id="dynamic-fit-graph" class="dynamic-graph-icon-button" type="button" aria-label="Fit graph" title="Fit both axes with space around the line"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><path d="M3 19h18M5 16C9 16 10 5 15 5c3 0 4 3 4 5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
						<button id="dynamic-fullscreen-toggle" class="dynamic-graph-icon-button" type="button" aria-pressed="false" aria-controls="dynamic-graph-panel" aria-label="Fullscreen graph" title="Fullscreen graph"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button>
						<div class="dynamic-point-inspector" aria-label="Selected point coordinates">
							<span id="dynamic-point-status">Select a point to edit its coordinates.</span>
							<label>X <input id="dynamic-point-x" type="number" step="1" aria-label="Selected point X value" disabled></label>
							<label>Y <input id="dynamic-point-y" type="number" step="1" aria-label="Selected point Y value" disabled><select id="dynamic-point-choice" aria-label="Selected point dropdown value" hidden disabled></select></label>
							<div id="dynamic-point-text-control" hidden><label for="dynamic-point-text">Text</label><input id="dynamic-point-text" type="text" aria-label="Custom text for selected point" placeholder="Custom text" disabled><button id="dynamic-apply-text" type="button" disabled>Use text</button></div>
						</div>
					</div>
					<div id="dynamic-lines-list" class="dynamic-lines-list" role="group" aria-label="Profiles for the selected setting"></div>
					<div class="dynamic-graph-wrap">
						<svg id="dynamic-settings-graph" viewBox="0 0 1000 500" preserveAspectRatio="none" role="group" tabindex="0" aria-label="Dynamic settings graph editor" aria-description="Drag points to move them, drag empty space to pan, pinch or scroll to zoom. Arrow keys move a selected point by the current scale; Shift moves it by ten steps. Delete removes the selected point."></svg>
						<div id="dynamic-current-values" class="dynamic-current-values" role="status" hidden></div>
					</div>
				</div>
			</section>
		</div>
	</dialog>
</div>`);
