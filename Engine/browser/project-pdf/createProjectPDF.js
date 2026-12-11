import { getDocumentFooterLabels, getDocumentMetadata } from "./documentMetadata.js";
import { getNestingDocumentLayout } from "./nestingDocumentLayout.js";
import { getDocumentBlocks, isDocumentDataBlock, isDocumentTextBlock, resolveDocumentBlock } from "./documentBlocks.js";
import { DEFAULT_EXPOSE } from "./exposeConfig.js";
import {
    createCabinetDocumentSvg,
    getCabinetDocumentDetails
} from "./cabinetSvgRenderer.js";
import { getExposeProfile } from "./exposeProfiles.js";
import { buildDocumentPages } from "./documentPages.js";
import { createCncProgramSvg } from "./cncProgramSvgRenderer.js";
import {
    COVER_BLOCK_LAYOUTS,
    getCabinetCardLayouts,
    getExposeCoverText,
    getExposeBlockLayout,
    getDocumentImagePlacement,
    getVisualTemplateLayouts
} from "./exposeLayout.js";
import { fitWithin, rasterizeImageBlob, rasterizeSvg } from "./svgUtils.js";

const PORTRAIT_WIDTH = 210;
const PORTRAIT_HEIGHT = 297;
const LANDSCAPE_WIDTH = 297;
const LANDSCAPE_HEIGHT = 210;
const PAGE_MARGIN = 12;
const NESTING_RASTER_SCALE = 2.2;

const cleanFileName = value => String(value || "Projekt")
    .split("")
    .map(character => character.charCodeAt(0) < 32 ? "-" : character)
    .join("")
    .replace(/[<>:"/\\|?*]/g, "-")
    .replace(/\s+/g, " ")
    .trim();

const formatDate = value => {
    if (!value) return new Date().toLocaleDateString("de-DE");
    const date = new Date(`${value}T12:00:00`);
    return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleDateString("de-DE");
};

const formatNumber = value => new Intl.NumberFormat("de-DE", {
    maximumFractionDigits: 1
}).format(Number(value) || 0);

export const getImagePageLayout = (width, height) => {
    const landscape = Number(width) > Number(height);
    if (landscape) {
        return {
            orientation: "landscape",
            pageWidth: PORTRAIT_HEIGHT,
            pageHeight: PORTRAIT_WIDTH,
            x: 0,
            y: 0,
            width: PORTRAIT_HEIGHT,
            height: PORTRAIT_WIDTH
        };
    }
    const fitted = fitWithin(
        width,
        height,
        PORTRAIT_WIDTH - PAGE_MARGIN * 2,
        PORTRAIT_HEIGHT - PAGE_MARGIN * 2
    );
    return {
        orientation: "portrait",
        pageWidth: PORTRAIT_WIDTH,
        pageHeight: PORTRAIT_HEIGHT,
        x: (PORTRAIT_WIDTH - fitted.width) / 2,
        y: (PORTRAIT_HEIGHT - fitted.height) / 2,
        width: fitted.width,
        height: fitted.height
    };
};

const drawFooter = (doc, expose, projectTitle, pageNumber = null) => {
    const width = doc.internal.pageSize.getWidth();
    const height = doc.internal.pageSize.getHeight();
    doc.setDrawColor(199, 196, 188);
    doc.setLineWidth(0.2);
    doc.line(PAGE_MARGIN, height - 9, width - PAGE_MARGIN, height - 9);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(5.8);
    doc.setTextColor(105, 111, 114);
    const [left, middle] = getDocumentFooterLabels(expose.metadata);
    doc.text(doc.splitTextToSize(left, width * 0.39)[0], PAGE_MARGIN, height - 5.4);
    doc.text(doc.splitTextToSize(middle || projectTitle, width * 0.32)[0], width * 0.64, height - 5.4, { align: "center" });
    if (pageNumber != null) doc.text(String(pageNumber).padStart(2, "0"), width - PAGE_MARGIN, height - 5.4, { align: "right" });
};

const drawSectionHeader = (doc, section, title, subtitle, expose, projectTitle, { minimal = false, pageNumber } = {}) => {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.5);
    doc.setTextColor(...(minimal ? [88, 99, 104] : [174, 96, 51]));
    doc.text(section, PAGE_MARGIN, 12);
    if (title) {
        doc.setFontSize(16);
        doc.setTextColor(27, 38, 45);
        doc.text(title, PAGE_MARGIN, 23);
    }
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.2);
    doc.setTextColor(105, 114, 119);
    doc.text(doc.splitTextToSize(subtitle, 260).slice(0, 1), PAGE_MARGIN, title ? 29 : 23);
    drawFooter(doc, expose, projectTitle, pageNumber);
};

const drawLogo = (doc, branding, x, y, maxWidth, maxHeight, warnings) => {
    if (!branding?.logoDataUrl) return false;
    try {
        const fitted = fitWithin(
            branding.logoWidth || maxWidth,
            branding.logoHeight || maxHeight,
            maxWidth,
            maxHeight
        );
        const format = String(branding.logoMimeType).includes("png") ? "PNG" : "JPEG";
        doc.addImage(
            branding.logoDataUrl,
            format,
            x,
            y + (maxHeight - fitted.height) / 2,
            fitted.width,
            fitted.height,
            undefined,
            "FAST"
        );
        return true;
    } catch (error) {
        warnings.push(`Unternehmenslogo: ${error.message}`);
        return false;
    }
};

const textLineLimit = (layout, fontSize, lineHeightFactor = 1.15) =>
    Math.max(1, Math.floor(layout.height / (fontSize * 0.3528 * lineHeightFactor)));

const drawLayoutText = (doc, text, layout, {
    font = "helvetica",
    style = "normal",
    fontSize = 9,
    color = [25, 36, 44],
    lineHeightFactor = 1.15,
    transform = value => value
} = {}) => {
    doc.setFont(font, style);
    doc.setFontSize(fontSize);
    doc.setTextColor(...color);
    const lines = doc
        .splitTextToSize(transform(String(text ?? "")), layout.width)
        .slice(0, textLineLimit(layout, fontSize, lineHeightFactor));
    doc.text(lines, layout.x, layout.y + fontSize * 0.3528, { lineHeightFactor });
};

const drawCover = (doc, { expose, project, customer, branding, warnings, pageNumber, templateId }) => {
    const projectTitle = project?.title || project?.name || "Projekt";
    const coverTitle = expose.documentMetadata?.title?.trim() || getExposeCoverText(expose, "title", projectTitle);
    const customerName = [customer?.firstName, customer?.lastName].filter(Boolean).join(" ");
    const description = getExposeCoverText(
        expose,
        "description",
        expose.profileId === "customer" ? "" : project?.description || "Projektunterlagen und Planungsstand in einer klaren Dokumentation."
    );

    doc.setFillColor(255, 255, 255);
    doc.rect(0, 0, LANDSCAPE_WIDTH, LANDSCAPE_HEIGHT, "F");
    const minimalTemplate = templateId === "minimal";
    if (!minimalTemplate) {
        doc.setFillColor(23, 42, 54);
        doc.rect(0, 0, 112, LANDSCAPE_HEIGHT, "F");
        doc.setFillColor(181, 100, 55);
        doc.rect(112, 0, 2.2, LANDSCAPE_HEIGHT, "F");
    }

    const layout = blockId => getExposeBlockLayout(
        expose,
        "cover",
        blockId,
        COVER_BLOCK_LAYOUTS[blockId]
    );
    const logo = layout("logo");

    if (!drawLogo(doc, branding, logo.x, logo.y, logo.width, logo.height, warnings)) {
        doc.setDrawColor(110, 131, 143);
        doc.setLineWidth(0.35);
        doc.roundedRect(logo.x, logo.y, logo.width, logo.height, 1.5, 1.5, "S");
        doc.setFont("helvetica", "bold");
        doc.setFontSize(6.2);
        doc.setTextColor(...(minimalTemplate ? [99, 112, 119] : [190, 202, 208]));
        doc.text("UNTERNEHMENSLOGO", logo.x + logo.width / 2, logo.y + logo.height / 2 + 2, { align: "center" });
    }

    drawLayoutText(doc, getExposeCoverText(expose, "eyebrow", "PROJEKTMAPPE"), layout("eyebrow"), {
        style: "bold", fontSize: layout("eyebrow").fontSize ?? 7, color: [213, 158, 119], transform: value => value.toUpperCase()
    });
    drawLayoutText(doc, coverTitle, layout("leftTitle"), {
        style: "bold", fontSize: layout("leftTitle").fontSize ?? 23, color: minimalTemplate ? [25, 36, 44] : [255, 255, 255], lineHeightFactor: 1.05
    });
    drawLayoutText(doc, getExposeCoverText(expose, "subtitle", DEFAULT_EXPOSE.cover.subtitle), layout("subtitle"), {
        fontSize: layout("subtitle").fontSize ?? 8.5, color: minimalTemplate ? [93, 105, 111] : [190, 202, 208], lineHeightFactor: 1.35
    });
    drawLayoutText(doc, expose.metadata.status, layout("status"), {
        style: "bold", fontSize: layout("status").fontSize ?? 6.5, color: [174, 96, 51], transform: value => value.toUpperCase()
    });
    drawLayoutText(doc, coverTitle, layout("rightTitle"), {
        style: "bold", fontSize: layout("rightTitle").fontSize ?? 26, color: [25, 36, 44], lineHeightFactor: 1.02
    });
    if (customerName) {
        drawLayoutText(doc, customerName, layout("customer"), {
            fontSize: 10, color: [93, 105, 111]
        });
    }

    drawLayoutText(doc, description, layout("description"), {
        fontSize: layout("description").fontSize ?? 9.2, color: [78, 93, 101], lineHeightFactor: 1.45
    });
    const meta = layout("meta");
    doc.setDrawColor(199, 193, 183);
    doc.setLineWidth(0.25);
    doc.line(meta.x, meta.y, meta.x + meta.width, meta.y);
    doc.setFontSize(6.2);
    doc.setTextColor(104, 111, 114);
    doc.text(`ERSTELLT ${expose.metadata.created}`, meta.x, meta.y + Math.min(5, meta.height));
    if (expose.cover.dataDate) doc.text(`DATENSTAND ${formatDate(expose.cover.dataDate)}`, meta.x, meta.y + Math.min(10, meta.height));
    doc.text(expose.metadata.projectNumber || expose.metadata.type.toUpperCase(), meta.x + meta.width, meta.y + Math.min(5, meta.height), { align: "right" });
    drawFooter(doc, expose, projectTitle, pageNumber);
};

const prepareRaster = async asset => {
    if (asset?.dataUrl) {
        return {
            dataUrl: asset.dataUrl,
            format: asset.format || "PNG",
            width: asset.width || 1,
            height: asset.height || 1
        };
    }
    if (!asset?.blob) throw new Error("Bilddatei fehlt.");
    return rasterizeImageBlob(asset.blob, { maxDimension: 3600 });
};

export { getDocumentImagePlacement as getContainedImagePlacement } from "./exposeLayout.js";

const cropRasterToLayout = (raster, layout, { printQuality, printColor } = {}) => new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
        try {
            const sourceWidth = image.naturalWidth || raster.width || 1;
            const sourceHeight = image.naturalHeight || raster.height || 1;
            const canvas = document.createElement("canvas");
            const highQuality = printQuality === "high";
            const maxDimension = highQuality ? 3600 : 1800;
            const pixelsPerMm = highQuality ? 300 / 25.4 : 6;
            const rasterScale = Math.min(pixelsPerMm, maxDimension / layout.width, maxDimension / layout.height);
            canvas.width = Math.max(1, Math.round(layout.width * rasterScale));
            canvas.height = Math.max(1, Math.round(layout.height * rasterScale));
            const context = canvas.getContext("2d");
            if (!context) throw new Error("Bildfläche konnte nicht initialisiert werden.");
            context.fillStyle = "#ffffff";
            context.fillRect(0, 0, canvas.width, canvas.height);
            const placement = getDocumentImagePlacement({
                sourceWidth,
                sourceHeight,
                targetWidth: canvas.width,
                targetHeight: canvas.height,
                fit: layout.fit,
                zoom: layout.zoom,
                cropX: layout.cropX,
                cropY: layout.cropY
            });
            if (printColor === "mono") context.filter = "grayscale(100%)";
            context.drawImage(
                image,
                placement.x,
                placement.y,
                placement.width,
                placement.height
            );
            resolve({ dataUrl: canvas.toDataURL("image/png"), format: "PNG" });
        } catch (error) {
            reject(error);
        }
    };
    image.onerror = () => reject(new Error("Der gewählte Bildausschnitt konnte nicht gerendert werden."));
    image.src = raster.dataUrl;
});

const drawCustomBlocks = async (doc, expose, page, { imageAssets = [], branding, warnings, sources }) => {
    const blocks = getDocumentBlocks(expose, page);
    for (const block of blocks) {
        const layout = block?.layout;
        if (!layout || !(layout.width > 0) || !(layout.height > 0)) continue;
        try {
            if (isDocumentDataBlock(block)) {
                const data = resolveDocumentBlock(block, sources);
                if (data.warning) warnings.push(`${page.label} · ${data.label}: ${data.warning}`);
                if (data.image) {
                    const image = await cropRasterToLayout(await prepareRaster(data.image), layout, expose);
                    doc.addImage(image.dataUrl, image.format, layout.x, layout.y, layout.width, layout.height, undefined, "FAST");
                } else {
                    drawLayoutText(doc, [data.label, ...(data.lines ?? [data.warning])].join("\n"), layout, {
                        fontSize: layout.fontSize ?? 9, color: [36, 51, 59]
                    });
                }
            } else if (isDocumentTextBlock(block)) {
                drawLayoutText(doc, block.text ?? "", layout, {
                    fontSize: Math.max(5, Math.min(36, Number(layout.fontSize) || 9)),
                    color: [36, 51, 59],
                    lineHeightFactor: 1.35
                });
            } else if (block.type === "qr") {
                if (!block.qrDataUrl) continue;
                const size = Math.min(layout.width, layout.height);
                doc.addImage(
                    block.qrDataUrl,
                    "PNG",
                    layout.x + (layout.width - size) / 2,
                    layout.y + (layout.height - size) / 2,
                    size,
                    size,
                    undefined,
                    "FAST"
                );
            } else if (block.type === "logo") {
                drawLogo(doc, branding, layout.x, layout.y, layout.width, layout.height, warnings);
            } else if (block.type === "image") {
                const asset = imageAssets.find(candidate => String(candidate.id) === String(block.imageId));
                if (!asset) continue;
                const cropped = await cropRasterToLayout(await prepareRaster(asset), layout, expose);
                doc.addImage(cropped.dataUrl, cropped.format, layout.x, layout.y, layout.width, layout.height, undefined, "FAST");
            }
        } catch (error) {
            warnings.push(`${block.type === "image" ? "Projektbild" : "Exposé-Objekt"}: ${error.message}`);
        }
    }
};

const drawVisualPage = async (doc, page, context) => {
    const { expose, projectTitle, warnings, imageAssets } = context;
    const { id, assetId, defaultTitle, section, heading, fallbackBody, templateId, pageNumber } = page;
    const assetCopy = expose.assetText[assetId] ?? {};
    const pageTitle = Object.hasOwn(assetCopy, "title") ? String(assetCopy.title ?? "") : defaultTitle;
    const layouts = getVisualTemplateLayouts(templateId);
    if (!["full-bleed", "caption"].includes(templateId)) {
        drawSectionHeader(doc, section, "", heading, expose, projectTitle, { minimal: templateId === "minimal", pageNumber });
    }
    const primary = page.visualKind === "image" ? context.images.get(assetId) ?? page.asset
        : context.viewAssets.get(assetId) ?? page.asset;
    const galleries = [
        ["image", id, primary],
        ["image2", `${id}:gallery`, context.images.get(page.galleryAssetId)]
    ];
    for (const [blockId, assetKey, defaultAsset] of galleries) {
        if (!layouts[blockId]) continue;
        const imageBox = getExposeBlockLayout(expose, id, blockId, layouts[blockId]);
        const overrideId = expose.imageOverrides[assetKey];
        const asset = overrideId
            ? imageAssets.find(candidate => String(candidate.id) === String(overrideId))
            : defaultAsset;
        try {
            const cropped = await cropRasterToLayout(await prepareRaster(asset), imageBox, expose);
            doc.addImage(cropped.dataUrl, cropped.format, imageBox.x, imageBox.y, imageBox.width, imageBox.height, undefined, "FAST");
        } catch (error) {
            warnings.push(`${page.label}: ${error.message}`);
            drawLayoutText(doc, "Bild nicht verfügbar", { ...imageBox, x: imageBox.x + 5, y: imageBox.y + 5 }, {
                fontSize: 9, color: [83, 98, 105]
            });
        }
    }

    doc.setFillColor(228, 221, 209);
    if (templateId === "info") doc.roundedRect(224, 37, 2.2, 158, 1, 1, "F");
    if (templateId === "info-horizontal") doc.roundedRect(12, 143, 273, 2.2, 1, 1, "F");
    if (layouts.title && layouts.body) {
        const titleBox = getExposeBlockLayout(expose, id, "title", layouts.title);
        const bodyBox = getExposeBlockLayout(expose, id, "body", layouts.body);
        drawLayoutText(doc, pageTitle, titleBox, {
            style: "bold", fontSize: titleBox.fontSize ?? 12.5, color: [28, 40, 47], lineHeightFactor: 1.12
        });
        drawLayoutText(doc, Object.hasOwn(assetCopy, "text") ? assetCopy.text : fallbackBody, bodyBox, {
            fontSize: bodyBox.fontSize ?? 7.4, color: [83, 98, 105], lineHeightFactor: 1.38
        });
    }
    if (templateId === "caption" || (templateId === "full-bleed" && expose.pageLayouts[id]?.showFooter)) {
        if (templateId === "full-bleed") {
            doc.setFillColor(255, 255, 255);
            doc.rect(0, 199, 297, 11, "F");
        }
        drawFooter(doc, expose, projectTitle, pageNumber);
    }
};

const drawWrappedLines = (doc, lines, x, startY, width, maxY) => {
    const availableHeight = Math.max(1, maxY - startY);
    let fontSize = 7;
    let wrappedLines = [];
    let heightUnits = 1;
    const createLayout = size => {
        doc.setFontSize(size);
        wrappedLines = lines.map(line => doc.splitTextToSize(line, width));
        heightUnits = wrappedLines.reduce((total, wrapped) => total + wrapped.length + 0.3, 0);
    };
    createLayout(fontSize);
    while (fontSize > 6.01 && heightUnits * fontSize * 0.46 > availableHeight) {
        fontSize = Math.max(6, fontSize - 0.2);
        createLayout(fontSize);
    }
    doc.setFont("helvetica", "normal");
    doc.setFontSize(fontSize);
    doc.setTextColor(54, 65, 72);
    const lineHeight = fontSize * 0.46;
    let y = startY;
    wrappedLines.forEach(wrapped => {
        wrapped.forEach(part => {
            if (y <= maxY) doc.text(part, x, y);
            y += lineHeight;
        });
        y += lineHeight * 0.3;
    });
    return heightUnits * fontSize * 0.46 <= availableHeight;
};

const drawCabinetCard = async (doc, cabinet, index, card, drawingBox, detail, includeFront, context) => {
    const { x, y, width, height, header, details } = card;
    doc.setFillColor(250, 249, 246);
    doc.setDrawColor(202, 202, 197);
    doc.roundedRect(x, y, width, height, 1.5, 1.5, "FD");
    doc.setFillColor(32, 47, 57);
    doc.rect(x, y, width, header, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(255, 255, 255);
    const name = `B${String(index + 1).padStart(2, "0")} · ${cabinet.name || `Korpus ${index + 1}`}`;
    doc.text(doc.splitTextToSize(name, width - 8)[0], x + 4, y + header * 0.65);

    const svg = createCabinetDocumentSvg(cabinet, { cncConfig: context.cncConfig, includeFront });
    const maxPixels = context.expose.printQuality === "high" ? 2200 : 1050;
    const targetPixels = fitWithin(svg.width, svg.height, maxPixels, maxPixels);
    const raster = await rasterizeSvg(svg.svg, { ...targetPixels, monochrome: context.expose.printColor === "mono" });
    const fitted = fitWithin(svg.width, svg.height, drawingBox.width, drawingBox.height);
    doc.addImage(raster.dataUrl, "PNG",
        drawingBox.x + (drawingBox.width - fitted.width) / 2,
        drawingBox.y + (drawingBox.height - fitted.height) / 2, fitted.width, fitted.height, undefined, "FAST");

    const { information, functions } = getCabinetDocumentDetails(cabinet, context.materials, detail);
    const lines = information.map(([label, value]) => `${label}: ${value}`);
    if (functions.length) lines.push("Funktionen / Innenausbau", ...functions.map(line => `• ${line}`));
    if (!drawWrappedLines(doc, lines, details.x, details.y + 2, details.width, details.y + details.height)) {
        context.warnings.push(`${cabinet.name || `Korpus ${index + 1}`}: Detailtext abgeschnitten. Weniger Korpusse pro Blatt oder Übersicht wählen.`);
    }
};

const drawCabinetPage = async (doc, page, context) => {
    const { cabinets, index, id, templateId, pageNumber, cabinetDetail } = page;
    const cards = getCabinetCardLayouts(templateId, cabinets.length);
    drawSectionHeader(
        doc, page.section, "Korpusblätter",
        `${context.expose.text.cabinetIntro} · Einheiten ${index + 1}–${index + cabinets.length}`,
        context.expose, context.projectTitle, { minimal: templateId === "minimal", pageNumber }
    );
    doc.setFillColor(228, 221, 209);
    if (templateId === "info") doc.roundedRect(224, 36, 2.2, 159, 1, 1, "F");
    if (templateId === "info-horizontal") doc.roundedRect(12, 143, 273, 2.2, 1, 1, "F");
    for (const [offset, cabinet] of cabinets.entries()) {
        const card = cards[offset];
        const drawing = getExposeBlockLayout(context.expose, id, `cabinetImage:${offset}`, card.drawing);
        await drawCabinetCard(doc, cabinet, index + offset, card, drawing, cabinetDetail, cabinetDetail === "detail" && cabinets.length === 1, context);
    }
};

const drawCutPlan = (doc, plan, cutPage, x, y, width, height) => {
    doc.setFillColor(239, 237, 231);
    doc.setDrawColor(201, 199, 192);
    doc.roundedRect(x, y, width, height, 1.5, 1.5, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.3);
    doc.setTextColor(169, 91, 48);
    doc.text(`SCHNITTFOLGE · ${cutPage.pageIndex + 1}/${cutPage.pageCount}`, x + 6, y + 10);
    doc.setFontSize(11);
    doc.setTextColor(28, 40, 47);
    doc.text(`Platte ${plan.plateNumber}`, x + 6, y + 21);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.2);
    doc.setTextColor(91, 102, 107);
    doc.text(`${formatNumber(plan.width)} × ${formatNumber(plan.height)} mm`, x + 6, y + 28);
    doc.setFontSize(5.2);
    doc.text(
        `Schnitte ${cutPage.startNumber || "–"}–${cutPage.endNumber || "–"} von ${cutPage.totalCuts}`,
        x + 6,
        y + 34
    );

    const startY = y + 39;
    const available = height - 45;
    const maximumRows = Math.max(1, ...cutPage.columns.map(column => column.length));
    const rowHeight = Math.min(11.5, available / maximumRows);
    const visibleHeight = Math.max(5.5, rowHeight - 0.8);
    const fontSize = Math.max(5.5, Math.min(7, visibleHeight * 0.65));
    const columnGap = cutPage.columnCount === 2 ? 2 : 0;
    const totalWidth = width - 10;
    const columnWidth = (totalWidth - columnGap * (cutPage.columnCount - 1)) / cutPage.columnCount;
    cutPage.columns.forEach((column, columnIndex) => {
        const columnX = x + 5 + columnIndex * (columnWidth + columnGap);
        column.forEach((cut, rowIndex) => {
            const rowY = startY + rowIndex * rowHeight;
            if (rowY + visibleHeight > y + height - 1) return;
            const markerRadius = Math.min(2.7, visibleHeight * 0.34);
            const markerX = columnX + markerRadius + 1.5;
            doc.setFillColor(255, 255, 255);
            doc.setDrawColor(209, 208, 202);
            doc.roundedRect(columnX, rowY, columnWidth, visibleHeight, 0.8, 0.8, "FD");
            doc.setFillColor(31, 43, 50);
            doc.circle(markerX, rowY + visibleHeight / 2, markerRadius, "F");
            doc.setFont("helvetica", "bold");
            doc.setFontSize(fontSize);
            doc.setTextColor(255, 255, 255);
            doc.text(String(cut.number), markerX, rowY + visibleHeight / 2 + fontSize * 0.13, { align: "center" });
            doc.setTextColor(33, 46, 53);
            const textX = markerX + markerRadius + 1.3;
            const stripSuffix = cut.stripId == null ? "" : ` · ${String(cut.stripId)}`;
            doc.text(
                cutPage.columnCount === 2
                    ? `${cut.direction === "vertical" ? "V" : "H"} · ${formatNumber(cut.position)} mm${stripSuffix}`
                    : `${cut.direction === "vertical" ? "V" : "H"} · ${cut.directionLabel}${stripSuffix}`,
                textX,
                rowY + Math.max(2.8, visibleHeight * 0.4)
            );
            doc.setFont("helvetica", "normal");
            doc.setTextColor(91, 102, 107);
            doc.text(
                cutPage.columnCount === 2
                    ? `L ${formatNumber(cut.length)} mm`
                    : `${cut.direction === "vertical" ? "X" : "Y"} ${formatNumber(cut.position)} mm · L ${formatNumber(cut.length)} mm`,
                textX,
                rowY + Math.max(5.2, visibleHeight - 1.4)
            );
        });
    });
    if (!plan.cuts.length) {
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7);
        doc.setTextColor(100, 109, 113);
        doc.text(doc.splitTextToSize("Für diese Platte sind noch keine Schnitte vorhanden.", width - 12), x + 6, y + 45);
    }
};

const drawCncPage = async (doc, page, context) => {
    const { programs: pagePrograms, templateId, pageNumber } = page;
    drawSectionHeader(
        doc,
        "05 / CNC-PROGRAMME",
        "CNC-Programme",
        "Kompakte Linienansichten mit Außenmaßen und vorhandenen Bearbeitungen.",
        context.expose,
        context.projectTitle,
        { minimal: templateId === "minimal", pageNumber }
    );
    const columns = pagePrograms.length <= 1 ? 1 : 2;
    const rows = Math.ceil(pagePrograms.length / columns);
    const gap = 2.2;
    const area = templateId === "info"
        ? { x: 12, y: 36, width: 205, height: 159 }
        : templateId === "info-horizontal"
            ? { x: 12, y: 36, width: 273, height: 103 }
            : { x: 12, y: 36, width: 273, height: 159 };
    if (templateId === "info") {
        doc.setFillColor(228, 221, 209);
        doc.roundedRect(224, 36, 2.2, 159, 1, 1, "F");
    } else if (templateId === "info-horizontal") {
        doc.setFillColor(228, 221, 209);
        doc.roundedRect(12, 143, 273, 2.2, 1, 1, "F");
    }
    const cardWidth = (area.width - gap * (columns - 1)) / columns;
    const cardHeight = (area.height - gap * (rows - 1)) / rows;
    for (const [index, program] of pagePrograms.entries()) {
        const column = index % columns;
        const row = Math.floor(index / columns);
        const x = area.x + column * (cardWidth + gap);
        const y = area.y + row * (cardHeight + gap);
        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(225, 222, 216);
        doc.setLineWidth(0.15);
        doc.roundedRect(x, y, cardWidth, cardHeight, 1.4, 1.4, "FD");
        if (templateId !== "minimal") {
            doc.setFillColor(207, 157, 119);
            doc.rect(x, y, cardWidth, 1.1, "F");
        }
        doc.setFont("helvetica", "bold");
        doc.setFontSize(Math.max(5, Math.min(8, cardHeight / 9)));
        doc.setTextColor(29, 43, 51);
        doc.text(String(program.label).slice(0, 42), x + 4, y + 7);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(4.8);
        doc.setTextColor(102, 112, 117);
        doc.text(`${program.cabinetNames.join(", ") || "CNC-Programm"} · ${program.quantity}×`, x + 4, y + 12);
        const graphic = createCncProgramSvg(program, { showDimensions: false });
        const targetPixels = fitWithin(graphic.width, graphic.height, 1000, 700);
        const raster = await rasterizeSvg(graphic.svg, { ...targetPixels, monochrome: context.expose.printColor === "mono" });
        const imageBox = { x: x + 1.5, y: y + 13, width: cardWidth - 3, height: cardHeight - 20 };
        const dimensionSpace = { left: 10, bottom: 9, top: 1, right: 1 };
        const drawingArea = {
            x: imageBox.x + dimensionSpace.left,
            y: imageBox.y + dimensionSpace.top,
            width: Math.max(1, imageBox.width - dimensionSpace.left - dimensionSpace.right),
            height: Math.max(1, imageBox.height - dimensionSpace.top - dimensionSpace.bottom)
        };
        const fitted = fitWithin(graphic.width, graphic.height, drawingArea.width, drawingArea.height);
        const drawingX = drawingArea.x + (drawingArea.width - fitted.width) / 2;
        const drawingY = drawingArea.y + (drawingArea.height - fitted.height) / 2;
        doc.addImage(raster.dataUrl, "PNG", drawingX, drawingY, fitted.width, fitted.height, undefined, "FAST");

        // Draw dimensions in PDF units after scaling the program graphic.
        // Their line width, offsets and font size therefore stay identical
        // across programs with very different aspect ratios.
        const bottomDimensionY = drawingY + fitted.height + 2.4;
        // Match the compact lateral spacing used by the live editor.
        // Keeping this close to the part also prevents the vertical
        // dimension from appearing detached on narrow CNC programs.
        const leftDimensionX = drawingX - 1.4;
        doc.setDrawColor(23, 36, 43);
        doc.setLineWidth(0.28);
        doc.line(drawingX, bottomDimensionY, drawingX + fitted.width, bottomDimensionY);
        doc.line(drawingX, bottomDimensionY - 1.5, drawingX, bottomDimensionY + 1.5);
        doc.line(drawingX + fitted.width, bottomDimensionY - 1.5, drawingX + fitted.width, bottomDimensionY + 1.5);
        doc.line(leftDimensionX, drawingY, leftDimensionX, drawingY + fitted.height);
        doc.line(leftDimensionX - 1.5, drawingY, leftDimensionX + 1.5, drawingY);
        doc.line(leftDimensionX - 1.5, drawingY + fitted.height, leftDimensionX + 1.5, drawingY + fitted.height);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(6.2);
        doc.setTextColor(23, 36, 43);
        doc.text(`${formatNumber(program.part.L)} mm`, drawingX + fitted.width / 2, bottomDimensionY + 3.2, { align: "center" });
        const verticalDimensionText = `${formatNumber(program.part.B)} mm`;
        const verticalDimensionTextWidth = doc.getTextWidth(verticalDimensionText);
        doc.text(verticalDimensionText, leftDimensionX - 1.4, drawingY + fitted.height / 2 + verticalDimensionTextWidth / 2, {
            angle: 90,
            baseline: "middle"
        });
        doc.setFont("helvetica", "bold");
        doc.setFontSize(6.2);
        doc.setTextColor(72, 87, 95);
        const thickness = program.part.D ?? program.part.Staerke;
        doc.text(`${formatNumber(program.part.L)} × ${formatNumber(program.part.B)} × ${thickness == null ? "–" : formatNumber(thickness)} mm · ${(program.part.CNC?.operations ?? []).length} Bearbeitungen`, x + cardWidth / 2, y + cardHeight - 2.8, { align: "center" });
    }
};

const drawManualPage = (doc, page, context) => {
    const { manual: manualPage, templateId: template, width: pageWidth, height: pageHeight, pageNumber } = page;
    doc.setFillColor(255, 255, 255);
    doc.rect(0, 0, pageWidth, pageHeight, "F");
    if (template === "info") {
        doc.setFillColor(228, 221, 209);
        doc.roundedRect(pageWidth * 0.754, pageHeight * 0.17, Math.max(1.5, pageWidth * 0.007), pageHeight * 0.76, 1, 1, "F");
    } else if (template === "info-horizontal") {
        doc.setFillColor(228, 221, 209);
        doc.roundedRect(pageWidth * 0.04, pageHeight * 0.705, pageWidth * 0.92, Math.max(1.5, pageHeight * 0.007), 1, 1, "F");
    }
    drawLayoutText(doc, `${String(pageNumber).padStart(2, "0")} / ${manualPage.eyebrow || "PROJEKTUNTERLAGEN"}`, { x: pageWidth * 0.04, y: pageHeight * 0.05, width: pageWidth * 0.88, height: pageHeight * 0.04 }, { style: "bold", fontSize: 6.5, color: [174, 96, 51], transform: value => value.toUpperCase() });
    drawLayoutText(doc, manualPage.subtitle || "Projektunterlagen", { x: pageWidth * 0.04, y: pageHeight * 0.095, width: pageWidth * 0.88, height: pageHeight * 0.055 }, { fontSize: 7.2, color: [105, 114, 119] });
    if (template === "title") {
        drawLayoutText(doc, manualPage.title || manualPage.label || "Zwischentitel", { x: pageWidth * 0.09, y: pageHeight * 0.37, width: pageWidth * 0.78, height: pageHeight * 0.23 }, { style: "bold", fontSize: 27, color: [27, 42, 50], lineHeightFactor: 1.05 });
    }
    drawFooter(doc, context.expose, context.projectTitle, pageNumber);
};

const drawNestingPage = async (doc, page, context) => {
    const { drawing, plan, cutPage, section, pageNumber } = page;
    const frames = getNestingDocumentLayout(page);
    drawSectionHeader(
        doc, section, page.nestingSheet === "cuts" ? "Schnittfolge" : "Nesting & Schnittplan",
        `${context.expose.text.nestingIntro} · ${page.label}${plan.thickness == null ? "" : ` · ${formatNumber(plan.thickness)} mm`}`,
        context.expose, context.projectTitle, { pageNumber }
    );
    if (frames.table) {
        const { x, y, width, height } = frames.table;
        drawCutPlan(doc, plan, cutPage, x, y, width, height);
    }
    if (frames.plan) {
        const { x, y, width, height } = frames.plan;
        const scale = context.expose.printQuality === "high" ? 3 : NESTING_RASTER_SCALE;
        const raster = await rasterizeSvg(drawing.svg, {
            width: drawing.width * scale,
            height: drawing.height * scale,
            monochrome: context.expose.printColor === "mono"
        });
        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(190, 193, 193);
        doc.roundedRect(x, y, width, height, 1.5, 1.5, "FD");
        const fitted = fitWithin(raster.width, raster.height, width - 6, height - 6);
        doc.addImage(raster.dataUrl, "PNG", x + (width - fitted.width) / 2, y + (height - fitted.height) / 2,
            fitted.width, fitted.height, undefined, "FAST");
    }
    if (frames.notes) {
        const { x, y, width, height } = frames.notes;
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7);
        doc.setTextColor(54, 65, 72);
        doc.text(plan.cuts.length ? `${plan.cuts.length} Schnitte · siehe Schnittfolge dieser Platte` : "Keine Schnitte vorhanden", x, y + 3);
        doc.text("Werkstattnotizen", x, y + 9);
        doc.line(x + 24, y + 9, x + width, y + 9);
        doc.line(x, y + height - 2, x + width, y + height - 2);
    }
};

function drawContentsPage(doc, page, context) {
    drawSectionHeader(doc, context.expose.metadata.type.toUpperCase(), page.label, "", context.expose,
        context.projectTitle, { pageNumber: page.pageNumber });
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    for (const [index, entry] of page.entries.entries()) {
        const y = 40 + index * 8;
        doc.setDrawColor(214, 214, 214);
        doc.line(13, y + 2, 284, y + 2);
        doc.setTextColor(33, 47, 55);
        doc.text(entry.label, 14, y);
        doc.text(String(entry.pageNumber), 283, y, { align: "right" });
    }
}

const pageRenderers = {
    cover: (doc, page, context) => drawCover(doc, { ...context, templateId: page.templateId }), visual: drawVisualPage, cabinet: drawCabinetPage,
    cnc: drawCncPage, manual: drawManualPage, nesting: drawNestingPage, contents: drawContentsPage,
    data: (doc, page, context) => drawSectionHeader(
        doc, "PROJEKTEXPOSÉ", page.label, "", context.expose, context.projectTitle, { pageNumber: page.pageNumber }
    )
};

function applyMonochrome(doc) {
    return new Proxy(doc, {
        get(target, property) {
            if (!["setFillColor", "setDrawColor", "setTextColor"].includes(property)) return target[property];
            return (...channels) => {
                if (channels.length === 3 && channels.every(value => typeof value === "number")) {
                    const [r, g, b] = channels;
                    return target[property](Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b));
                }
                return target[property](...channels);
            };
        }
    });
}

export async function createProjectPDF({
    createDocument,
    project,
    customer,
    images = [],
    customImageAssets = images,
    viewAssets = [],
    cabinets = [],
    partsList = [],
    nesting = [],
    materials = [],
    cncConfig,
    expose: exposeValue,
    companySettings,
    appendPartsList,
    manifest
}) {
    if (typeof createDocument !== "function") {
        throw new Error("PDF-Dokument konnte nicht initialisiert werden.");
    }

    const configuration = manifest?.expose ?? getExposeProfile(exposeValue);
    const original = createDocument();
    const doc = configuration.printColor === "mono" ? applyMonochrome(original) : original;
    const warnings = [];
    const printsPartsList = manifest
        ? manifest.printPages.some(page => page.kind === "parts")
        : configuration.sections.partsList !== false && partsList.length > 0;
    const partsPages = printsPartsList && typeof appendPartsList === "function"
        ? appendPartsList(doc, partsList, { addPage: true, numberPages: false })
        : [];
    const { expose: configured, printPages, sources } = manifest ?? buildDocumentPages({
        expose: configuration, images, viewAssets, cabinets, partsList, partsPages, nesting, materials
    });
    if (!printPages.length) throw new Error("Keine Seiten für den Druck ausgewählt.");

    const metadata = getDocumentMetadata(configured, project);
    const expose = { ...configured, metadata };
    const projectTitle = metadata.title;
    let branding = companySettings?.branding;
    if (branding?.logoDataUrl && expose.printColor === "mono") {
        try {
            const width = Number(branding.logoWidth) || 600;
            const height = Number(branding.logoHeight) || 200;
            const raster = await cropRasterToLayout({ dataUrl: branding.logoDataUrl }, { width: width / 8, height: height / 8 }, expose);
            branding = { ...branding, logoDataUrl: raster.dataUrl, logoMimeType: "image/png" };
        } catch (error) {
            warnings.push(`Unternehmenslogo: ${error.message}`);
            branding = undefined;
        }
    }
    const context = {
        expose, project, customer, projectTitle, materials, cncConfig, warnings,
        sources: { ...sources, materials: materials.length ? materials : sources?.materials,
            viewAssets: viewAssets.length ? viewAssets : sources?.viewAssets },
        imageAssets: customImageAssets, branding,
        images: new Map(images.map(asset => [String(asset.id), asset])),
        viewAssets: new Map(viewAssets.map(asset => [String(asset.id), asset]))
    };
    const documentType = metadata.type;
    doc.setProperties({
        title: projectTitle,
        subject: documentType,
        author: [customer?.firstName, customer?.lastName].filter(Boolean).join(" ")
    });

    const partsById = new Map(partsPages.map(page => [page.id, page.pageNumber]));
    const rendered = new Map();
    for (const page of printPages) {
        try {
            if (page.kind === "parts") {
                const sourcePage = partsById.get(page.id);
                if (!sourcePage) throw new Error("Die Teileliste hat sich geändert. Bitte Vorschau neu laden.");
                doc.setPage(sourcePage);
                drawFooter(doc, expose, projectTitle, page.pageNumber);
            } else {
                doc.addPage("a4", page.width > page.height ? "landscape" : "portrait");
                const renderer = pageRenderers[page.kind];
                await renderer(doc, page, { ...context, pageNumber: page.pageNumber });
            }
            await drawCustomBlocks(doc, expose, page, context);
            rendered.set(doc.internal.getCurrentPageInfo().pageNumber, page.id);
        } catch (error) {
            throw new Error(`${page.label}: ${error.message}`, { cause: error });
        }
    }

    // The existing table renderer paginates vector output in one pass. Keep just
    // its chosen pages and move those into their positions in the manifest.
    const currentOrder = [];
    for (let index = doc.getNumberOfPages(); index > 0; index -= 1) {
        if (rendered.has(index)) currentOrder.unshift(rendered.get(index));
        else doc.deletePage(index);
    }
    printPages.forEach(({ id }, index) => {
        const previousIndex = currentOrder.indexOf(id);
        if (previousIndex === index) return;
        doc.movePage(previousIndex + 1, index + 1);
        currentOrder.splice(index, 0, currentOrder.splice(previousIndex, 1)[0]);
    });
    if (doc.getNumberOfPages() !== printPages.length || currentOrder.some((id, index) => id !== printPages[index].id)) {
        throw new Error("Die PDF-Seiten stimmen nicht mit der Druckauswahl überein.");
    }
    doc.save(`${cleanFileName(projectTitle)} - ${cleanFileName(documentType)}.pdf`);
    return { warnings, pageIds: currentOrder };
}
