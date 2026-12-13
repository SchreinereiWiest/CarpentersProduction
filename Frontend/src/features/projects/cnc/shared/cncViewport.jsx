import { useRef, useState } from "react";
import CncPartsLayer
    from "./view/cncPartsLayer.jsx";

import CncOperationsLayer
    from "./cncOperationLayer.jsx";

import CncDimensionLayer
    from "./view/cncDimensionLayer.jsx";
import CncCompensationLayer
    from "./view/cncCompensationLayer.jsx";
import CncStopLayer
    from "./view/cncStopLayer.jsx";


export default function CncViewport({
    part,
    selectedOperationId,
    onSelectOperation,
    onSelectPart,
    operations,
    selectedFace,
    selectedOperationIds,
    compensationPaths = [],
    programHeader = null,
    onCanvasPoint,
    pointPicking = false,
    touchControls = false
}) {
    const [viewport, setViewport] = useState({ scale: 1, x: 0, y: 0 });
    const [panMode, setPanMode] = useState(false);
    const drag = useRef(null);

    if (
        !part
    ) {

        return (
            <div className="
                h-full
                w-full
                flex
                items-center
                justify-center
                text-gray-500
            ">

                Kein Bauteil ausgewählt

            </div>
        );

    }


    const width =
        Number(
            part.L
        ) || 600;


    const height =
        Number(
            part.B
        ) || 600;


    /*
     * Etwas mehr Platz, damit die
     * Maßlinien nicht abgeschnitten werden.
     */

    const padding =
        100;
    const fullWidth = width + padding * 2;
    const fullHeight = height + padding * 2;
    const scale = touchControls ? viewport.scale : 1;
    const boxWidth = fullWidth / scale;
    const boxHeight = fullHeight / scale;
    const panning = touchControls && panMode;
    const zoom = factor => setViewport(current => ({ ...current, scale: Math.max(1, Math.min(4, current.scale * factor)) }));
    const mirrorX = programHeader?.displayMirrorX === true;
    const mirrorY = programHeader?.displayMirrorY === true;
    const machiningTransform = `translate(${mirrorX ? width : 0} ${mirrorY ? height : 0}) scale(${mirrorX ? -1 : 1} ${mirrorY ? -1 : 1})`;





    /*
     * =====================================================
     * Ausgewählte Operation ermitteln
     * =====================================================
     */

    const selectedOperation =
        operations.find(
            (
                operation,
                index
            ) => {

                const operationId =
                    operation.id ??
                    `operation-${index}`;


                return (
                    String(
                        operationId
                    ) ===
                    String(
                        selectedOperationId
                    )
                );

            }
        ) ?? null;


    return (

        <div className="
            relative
            h-full
            w-full
        ">
            {touchControls && <div className="absolute bottom-3 right-16 z-10 flex flex-wrap gap-1">
                <button type="button" className="ui-button" aria-label="CNC-Ansicht verkleinern" onClick={() => zoom(0.8)}>−</button>
                <button type="button" className="ui-button" aria-label="CNC-Ansicht vergrößern" onClick={() => zoom(1.25)}>+</button>
                <button type="button" className="ui-button" aria-pressed={panning} onClick={() => setPanMode(current => !current)}>Verschieben</button>
                <button type="button" className="ui-button" onClick={() => setViewport({ scale: 1, x: 0, y: 0 })}>Einpassen</button>
            </div>}




            {/* =================================================
             * SVG
             * ================================================= */}

            <svg

                className="
                    cnc-viewport
                    h-full
                    w-full
                "

                viewBox={`${width / 2 - boxWidth / 2 + (touchControls ? viewport.x : 0)} ${height / 2 - boxHeight / 2 + (touchControls ? viewport.y : 0)} ${boxWidth} ${boxHeight}`}

                preserveAspectRatio="
                    xMidYMid meet
                "
                onClick={event => {
                    if (!pointPicking || !onCanvasPoint) return;
                    const svg = event.currentTarget;
                    const point = svg.createSVGPoint();
                    point.x = event.clientX;
                    point.y = event.clientY;
                    const matrix = svg.getScreenCTM();
                    if (!matrix) return;
                    const local = point.matrixTransform(matrix.inverse());
                    onCanvasPoint({
                        x: Number((mirrorX ? width - local.x : local.x).toFixed(3)),
                        y: Number((mirrorY ? height - local.y : local.y).toFixed(3))
                    });
                }}
                onPointerDownCapture={event => {
                    if (!panning) return;
                    const screenScale = event.currentTarget.getScreenCTM()?.a;
                    if (!screenScale) return;
                    event.stopPropagation();
                    event.currentTarget.setPointerCapture(event.pointerId);
                    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, screenScale, viewport };
                }}
                onPointerMove={event => {
                    const start = drag.current;
                    if (start?.id !== event.pointerId) return;
                    setViewport({ ...start.viewport, x: start.viewport.x - (event.clientX - start.x) / start.screenScale,
                        y: start.viewport.y - (event.clientY - start.y) / start.screenScale });
                }}
                onLostPointerCapture={() => { drag.current = null; }}
                onClickCapture={event => { if (panning) event.stopPropagation(); }}
                style={{ cursor: panning ? "grab" : pointPicking ? "crosshair" : undefined, touchAction: panning ? "none" : undefined }}
            >


                {/* =================================================
                 * Raster
                 * ================================================= */}

                <defs>

                    <pattern
                        id="cnc-grid"
                        width="50"
                        height="50"
                        patternUnits="userSpaceOnUse"
                    >

                        <path
                            d="
                                M 50 0
                                L 0 0
                                0 50
                            "
                            fill="none"
                            stroke="var(--cnc-editor-grid)"
                            strokeWidth="0.5"
                        />

                    </pattern>

                </defs>


                <rect

                    x={
                        -padding
                    }

                    y={
                        -padding
                    }

                    width={
                        width +
                        padding * 2
                    }

                    height={
                        height +
                        padding * 2
                    }

                    fill="var(--cnc-editor-background)"

                />


                <rect

                    x={
                        -padding
                    }

                    y={
                        -padding
                    }

                    width={
                        width +
                        padding * 2
                    }

                    height={
                        height +
                        padding * 2
                    }

                    fill="url(#cnc-grid)"

                />


                {/* =================================================
                 * Bauteil
                 * ================================================= */}

                <CncPartsLayer
                    part={
                        part
                    }

                    onSelect={
                        onSelectPart
                    }

                    allowCanvasClick={
                        pointPicking
                    }

                />

                <CncStopLayer partWidth={width} header={programHeader} />


                {/* =================================================
                 * CNC Bearbeitungen
                 * ================================================= */}

                <g transform={machiningTransform}>
                <CncOperationsLayer
                    part={
                        part
                    }

                    operations={
                        operations
                    }

                    selectedOperationId={
                        selectedOperationId
                    }

                    selectedOperationIds={
                        selectedOperationIds
                    }

                    onSelectOperation={
                        onSelectOperation
                    }

                    selectedFace={
                        selectedFace
                    }

                />

                <CncCompensationLayer
                    paths={compensationPaths}
                    selectedFace={selectedFace}
                />
                </g>


                {/* =================================================
                 * Maßlinien der ausgewählten Bearbeitung
                 *
                 * Ganz zum Schluss zeichnen, damit sie
                 * immer sichtbar bleiben.
                 * ================================================= */}

                <CncDimensionLayer

                    part={
                        part
                    }

                    operation={
                        selectedOperation
                    }

                    mirrorX={
                        mirrorX
                    }

                    mirrorY={
                        mirrorY
                    }

                />

            </svg>

        </div>

    );

}
