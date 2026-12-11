import { getMaterialNumber } from "../materials.js";
import { getGrainValue } from "../materials.js";

export const createPart = ({
    PID,
    name,
    type,
    quantity = 1,

    L,
    B,
    T,

    materialId,

    materials,

    edges = {},

    cnc = null,

    position = null,

    source = null,

    note = "",

    color
}) => {

    const part = {

        PID,

        BPID: "Nein",

        Objektname:
            name,

        Plattentyp:
            type,

        Anzahl:
            Number(quantity),

        L:
            Number(L),

        B:
            Number(B),

        T:
            Number(T),

        ...(materialId && { materialId }),

        MID:
            getMaterialNumber(
                materials,
                materialId
            ),

        Maserung:
            getGrainValue(
                materials,
                materialId
            ),

        ELID:
            edges.ELID ?? "",

        ERID:
            edges.ERID ?? "",

        ETID:
            edges.ETID ?? "",

        EBID:
            edges.EBID ?? "",

        Kante:
            `${edges.ELID ?? ""}:` +
            `${edges.ERID ?? ""}:` +
            `${edges.ETID ?? ""}:` +
            `${edges.EBID ?? ""}`,

        Notiz:
            note,

        color:
            color
    };


    if (cnc) {
        part.CNC = cnc;
    }

    if (position) {
        part.Position = position;
    }


    if (source) {
        part.Source = source;
    }

    return part;
};
