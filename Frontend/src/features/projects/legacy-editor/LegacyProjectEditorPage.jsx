import SideBar from "../../../shared/components/sideBar.jsx"
import ProjectBar from "../../../shared/components/projectBar.jsx"
import MobileWorkspaceGuard from "../../../shared/components/MobileWorkspaceGuard.jsx"

import { useState, useEffect } from 'react'
import { setCurrentStack } from "three/src/nodes/tsl/TSLCore.js";
import axios from 'axios';
import { useNavigate } from 'react-router';
import { useParams } from 'react-router';

import { corpusPresets, platePresets } from "./helper.js";
import { useCorpus } from "./useProjectEditor.js";
import CorpusLeft from "./corpusLeft.jsx";
import CorpusMiddle from "./corpusMiddle.jsx";
import CorpusRight from "./corpusRight.jsx";
import { useLocation } from "react-router";
import { importCadData } from "./importCAD.js";

function CreateProject() {

    const { id } = useParams();
    const location = useLocation();

    const mode =
        location.state?.mode === "edit"
            ? "edit"
            : "create";

    // -------------------------------------------------
    // Daten vom CabinetEditor
    // -------------------------------------------------
    const cadData = location.state?.cadData ?? location.state?.partList;

    const incomingCabinets =
        location.state?.cabinets ?? null;
    const incomingWorkspace = location.state?.cabinetWorkspace ?? null;

    const incomingUserId = location.state?.userId ?? null;

    const [customer, setCustomer] = useState(incomingUserId ? undefined : null);


    const EditorState = useCorpus();

    const {
    // Auswahl
    corpuses,
    setCorpuses,
    
    activeCorpus,
    setActiveCorpus,

    activePlate,
    setActivePlate,

    // Korpusdaten
    selectedQuantity,
    setSelectedQuantity,

    selectedWidth,
    setSelectedWidth,

    selectedHeigth,
    setSelectedHeigth,

    selectedDepth,
    setSelectedDepth,

    selectedName,
    setSelectedName,

    selectedPreset,
    setSelectedPreset,

    // Material
    KorpusMaterialId,
    setKorpusMaterialId,

    EdgeMaterialId,
    setEdgeMaterialId,

    // Bearbeitungsstatus
    KorpusEdit,
    setkorpusEdit,

    // Materialdatenbank
    materials,
    setMaterials,

    // Status
    loading,
    setLoading,

    error,
    setError,

    createCorpus,
    updateInput,
    addChildPlate,
    updateChildMaterial,
    updateChildren

} = EditorState;
    
    useEffect(() => {

    if (!cadData || loading) return;

    const corpuses = importCadData(cadData, materials);

    setCorpuses(corpuses);

}, [cadData, loading, materials]);
    
    useEffect(() => {
    
    const loadMaterials =
    async () => {
    
    try {
    
    setLoading(true);
    
    const response = await axios.get("/api/materials/get");
    
    setMaterials(
    response.data.materials
    );
    
    } catch (error) {
    
    console.error(
    "Materialien konnten nicht geladen werden:",
    error
    );
    
    setError(
    "Materialien konnten nicht geladen werden."
    );
    
    } finally {
    
    setLoading(false);
    
    }
    
    };
    
    loadMaterials();
    
    }, []);

    useEffect(() => {
        if (mode !== "create" || !incomingUserId) return;
        let cancelled = false;
        axios.get(`/api/customers/get/${incomingUserId}`).then(({ data }) => {
            if (!cancelled) setCustomer(data.customer);
        }).catch(error => {
            if (!cancelled) {
                console.error("Kunde konnte nicht vorausgewählt werden:", error);
                setCustomer(null);
            }
        });
        return () => { cancelled = true; };
    }, [mode, incomingUserId]);

    return <>
    <div className='bg-gray-900 text-white justify-left h-screen overflow-hidden flex'>

        <SideBar selected={2} />

        <MobileWorkspaceGuard title="Projekteditor" />

        <main className="flex-1 overflow-hidden flex flex-col">

            <div className="flex-1 overflow-hidden xl:p-6 p-2">

                <div className="project-editor-layout grid grid-cols-[280px_1fr_340px] xl:gap-6 gap-2 h-full">

                    <CorpusLeft EditorState={EditorState} />

                    <CorpusMiddle EditorState={EditorState} />

                    <CorpusRight EditorState={EditorState} mode={mode} id={id} incomingCabinets={incomingCabinets} incomingWorkspace={incomingWorkspace} nCustomer={customer}/>

                </div>

            </div>

        </main>

    </div>
</>
}

export default CreateProject
