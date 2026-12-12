import { useEditorHistory, useUnsavedEditorWarning } from "../../../shared/workspace/editor-history.js";
import { useEditorForm } from "../../../shared/workspace/editor-commands.js";
import { useRef, useState } from 'react'
import SideBar from '../../../shared/components/sideBar.jsx'
import axios from 'axios';
import { useNavigate } from 'react-router';

const emptyContact = {
    firstName: "",
    lastName: "",
    companyName: "",
    email: "",
    phoneMobile: "",
    phoneLandline: "",
    preferredContact: "",
    newsletterOptIn: false,
    customerRating: 0,
    source: "",
    street: "",
    houseNumber: "",
    postalCode: "",
    city: "",
    country: "",
    floor: "",
    parkingInfo: "",
    notes: "",
    elevatorAvailable: false,
};

function Contacts() {

    const editor = useEditorHistory(emptyContact);
    const {
        firstName, lastName, companyName, email, phoneMobile,
        phoneLandline, preferredContact, newsletterOptIn, customerRating, source,
        street, houseNumber, postalCode, city, country,
        floor, parkingInfo, notes, elevatorAvailable
    } = editor.history.present;
    const setField = (field, value) => editor.commit(current => ({ ...current, [field]: value }));
    const savePending = useRef(false);
    const [saving, setSaving] = useState(false);
    const [saveError, setSaveError] = useState("");
    const formRef = useEditorForm({ page: true, editor, busy: saving });
    useUnsavedEditorWarning(editor.canUndo);

    const navigate = useNavigate();

    const handleSubmit = async event => {
        event.preventDefault();
        if (savePending.current) return;
        savePending.current = true;
        setSaving(true);
        setSaveError("");
        try {
            await axios.post("/api/customers/new", {
                firstName,
                lastName,
                companyName,
                email,
                phoneMobile,
                phoneLandline,
                preferredContact,
                newsletterOptIn,
                customerRating,
                source,
                notes,
                street,
                houseNumber,
                postalCode,
                city,
                country,
                floor,
                elevatorAvailable,
                parkingInfo
            },
                {
                    withCredentials: true
                });

            navigate("/kontakte");
        } catch (error) {
            setSaveError(error.response?.data?.message || "Der Kontakt konnte nicht gespeichert werden.");
        } finally {
            savePending.current = false;
            setSaving(false);
        }
    };

    return (
<>
    <div className='h-screen bg-gray-900 text-white flex justify-left'>

        <SideBar selected={5} className="flex-1" />

        <main className="h-full min-w-0 flex-1 overflow-y-auto px-4 pt-4 sm:px-8 sm:pt-8">

            <div>

                <div>
                    <form ref={formRef} {...editor.captureProps} data-tour="contact-form" className="grid gap-8 lg:grid-cols-2 lg:gap-12 lg:pr-12" onSubmit={handleSubmit}>
                        <div className="w-full">
                             <label className="mb-5 block text-base font-semibold text-gray-300 sm:text-xl">
                                User Details
                            </label>
                            <div className="-mx-3 flex flex-wrap">
                               
                                <div className="w-full px-3 sm:w-1/2">
                                    
                                    <div className="mb-5">
                                        <input type="text" name="firstName" id="firstName" placeholder="First Name"
                                            value={firstName} onChange={(e)=> setField("firstName", e.target.value)}
                                        className="w-full rounded-md border border-[#e0e0e0] bg-white py-3 px-6
                                        text-base font-medium text-[#6B7280] outline-none focus:border-[#6A64F1]
                                        focus:shadow-md" /></div>
                                </div>
                                <div className="w-full px-3 sm:w-1/2">
                                    
                                    <div className="">
                                        <input type="text" name="lastName" id="lastName" placeholder="Last Name"
                                            value={lastName} onChange={(e)=> setField("lastName", e.target.value)}
                                        className="w-full rounded-md border border-[#e0e0e0] bg-white py-3 px-6
                                        text-base font-medium text-[#6B7280] outline-none focus:border-[#6A64F1]
                                        focus:shadow-md" />
                                    </div>
                                </div>

                            </div>

                            <div className="mb-5">
                                
                                <input type="text" name="companyName" id="companyName" placeholder="Company Name"
                                    value={companyName} onChange={(e)=> setField("companyName", e.target.value)}
                                className="w-full rounded-md border border-[#e0e0e0] bg-white py-3 px-6 text-base
                                font-medium text-[#6B7280] outline-none focus:border-[#6A64F1] focus:shadow-md" />
                            </div>

                            <div className="mb-5">
                                
                                <input type="email" name="email" id="email" placeholder="Email" value={email}
                                    onChange={(e)=> setField("email", e.target.value)}
                                className="w-full rounded-md border border-[#e0e0e0] bg-white py-3 px-6 text-base
                                font-medium text-[#6B7280] outline-none focus:border-[#6A64F1] focus:shadow-md" />
                            </div>

                            <div className="mb-5">
                                
                                <input type="text" name="phoneMobile" id="phoneMobile" placeholder="Phone Mobile"
                                    value={phoneMobile} onChange={(e)=> setField("phoneMobile", e.target.value)}
                                className="w-full rounded-md border border-[#e0e0e0] bg-white py-3 px-6 text-base
                                font-medium text-[#6B7280] outline-none focus:border-[#6A64F1] focus:shadow-md" />
                            </div>

                            <div className="mb-5">
                               
                                <input type="text" name="phoneLandline" id="phoneLandline" placeholder="Phone Landline"
                                    value={phoneLandline} onChange={(e)=> setField("phoneLandline", e.target.value)}
                                className="w-full rounded-md border border-[#e0e0e0] bg-white py-3 px-6 text-base
                                font-medium text-[#6B7280] outline-none focus:border-[#6A64F1] focus:shadow-md" />
                            </div>

                            <div className="-mx-3 flex flex-wrap">
                                <div className="w-full px-3 sm:w-1/2">
                              
                                    <div className="mb-5">
                                        <input type="text" name="preferredContact" id="preferredContactMethod"
                                            placeholder="Preferred Contact Method" value={preferredContact}
                                            onChange={(e)=> setField("preferredContact", e.target.value)}
                                        className="w-full rounded-md border border-[#e0e0e0] bg-white py-3 px-6
                                        text-base font-medium text-[#6B7280] outline-none focus:border-[#6A64F1]
                                        focus:shadow-md" /></div>
                                </div>
                                <div className="w-full px-3 sm:w-1/2">
                                    <label htmlFor="newsletterOptIn" className="mb-3 block text-base font-medium text-gray-300">
                                        Newsletter Opt-In
                                    </label>
                                    <div className="">
                                        <input type="checkbox" name="newsletterOptIn" id="newsletterOptIn"
                                            placeholder="Newsletter Opt-In" checked={newsletterOptIn} onChange={(e)=>
                                        setField("newsletterOptIn", e.target.checked)}
                                        className="w-full rounded-md border border-[#e0e0e0] bg-white py-3 px-6
                                        text-base font-medium text-[#6B7280] outline-none focus:border-[#6A64F1]
                                        focus:shadow-md" />
                                    </div>
                                </div>

                            </div>

                            <div className="-mx-3 flex flex-wrap">
                                <div className="w-full px-3 sm:w-1/2">
                             
                                    <div className="mb-5">
                                        <input type="number" name="customerRating" id="customerRating"
                                            placeholder="Customer Rating" value={customerRating} onChange={(e)=>
                                        setField("customerRating", e.target.value)}
                                        className="w-full rounded-md border border-[#e0e0e0] bg-white py-3 px-6
                                        text-base font-medium text-[#6B7280] outline-none focus:border-[#6A64F1]
                                        focus:shadow-md" /></div>
                                </div>

                            </div>

                            <div className="mb-2">
                           
                                <input type="text" name="source" id="source" placeholder="Source" value={source}
                                    onChange={(e)=> setField("source", e.target.value)}
                                className="w-full rounded-md border border-[#e0e0e0] bg-white py-3 px-6 text-base
                                font-medium text-[#6B7280] outline-none focus:border-[#6A64F1] focus:shadow-md" />
                            </div>

                        </div>

                        <div className="w-full">
                             <label className="mb-5 block text-base font-semibold text-gray-300 sm:text-xl">
                                Address Details
                            </label>
                      
                            <div className="-mx-3 flex flex-wrap">
                                <div className="w-full px-3 sm:w-1/2">
                                    <div className="mb-5">
                                        <input type="text" name="area" id="street" placeholder="Street" value={street}
                                            onChange={(e)=> setField("street", e.target.value)}
                                        className="w-full rounded-md border border-[#e0e0e0] bg-white py-3 px-6 text-base
                                        font-medium text-[#6B7280] outline-none focus:border-[#6A64F1] focus:shadow-md"
                                        />
                                    </div>
                                </div>
                                <div className="w-full px-3 sm:w-1/2">
                                    <div className="mb-5">
                                        <input type="text" name="houseNumber" id="houseNumber"
                                            placeholder="House Number" value={houseNumber} onChange={(e)=>
                                        setField("houseNumber", e.target.value)}
                                        className="w-full rounded-md border border-[#e0e0e0] bg-white py-3 px-6 text-base
                                        font-medium text-[#6B7280] outline-none focus:border-[#6A64F1] focus:shadow-md"
                                        />
                                    </div>
                                </div>
                                <div className="w-full px-3 sm:w-1/2">
                                    <div className="mb-5">
                                        <input type="text" name="postalCode" id="postCode" placeholder="Post Code"
                                            value={postalCode} onChange={(e)=> setField("postalCode", e.target.value)}
                                        className="w-full rounded-md border border-[#e0e0e0] bg-white py-3 px-6 text-base
                                        font-medium text-[#6B7280] outline-none focus:border-[#6A64F1] focus:shadow-md"
                                        />
                                    </div>
                                </div>
                                <div className="w-full px-3 sm:w-1/2">
                                    <div className="mb-5">
                                        <input type="text" name="city" id="city" placeholder="City" value={city}
                                            onChange={(e)=> setField("city", e.target.value)}
                                        className="w-full rounded-md border border-[#e0e0e0] bg-white py-3 px-6 text-base
                                        font-medium text-[#6B7280] outline-none focus:border-[#6A64F1] focus:shadow-md"
                                        />
                                    </div>
                                </div>
                                <div className="w-full px-3 sm:w-1/2">
                                    <div className="mb-5">
                                        <input type="text" name="country" id="country" placeholder="Country"
                                            value={country} onChange={(e)=> setField("country", e.target.value)}
                                        className="w-full rounded-md border border-[#e0e0e0] bg-white py-3 px-6 text-base
                                        font-medium text-[#6B7280] outline-none focus:border-[#6A64F1] focus:shadow-md"
                                        />
                                    </div>
                                </div>
                                <div className="w-full px-3 sm:w-1/2">
                                    <div className="mb-5">
                                        <input type="text" name="floor" id="floor" placeholder="Floor" value={floor}
                                            onChange={(e)=> setField("floor", e.target.value)}
                                        className="w-full rounded-md border border-[#e0e0e0] bg-white py-3 px-6 text-base
                                        font-medium text-[#6B7280] outline-none focus:border-[#6A64F1] focus:shadow-md"
                                        />
                                    </div>
                                </div>
                                <div className="w-full px-3 sm:w-1/2">
                                    <div className="mb-5">
                                        <input type="text" name="parkingInfo" id="parkingInfo"
                                            placeholder="Parking Information" value={parkingInfo} onChange={(e)=>
                                        setField("parkingInfo", e.target.value)}
                                        className="w-full rounded-md border border-[#e0e0e0] bg-white py-3 px-6 text-base
                                        font-medium text-[#6B7280] outline-none focus:border-[#6A64F1] focus:shadow-md"
                                        />
                                    </div>
                                </div>

                            </div>
                            {saveError && <p role="alert" className="text-sm text-red-300">{saveError}</p>}
                            <button type="submit" data-editor-save disabled={saving}
                    className="hover:shadow-form w-full rounded-md bg-gray-700 hover:bg-gray-600 duration-300 py-3 px-8 text-center text-base font-semibold text-white outline-none">
                    Speichern
                </button>

                        </div>

                    </form>
                </div>
            </div>

        </main>
    </div>
</>
);
}
export default Contacts;
