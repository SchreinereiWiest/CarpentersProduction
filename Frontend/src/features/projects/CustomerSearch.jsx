import { useEffect, useState } from "react";
import axios from "axios";
import { customerDisplayName } from "../customers/crm/customerCrmUtils.js";

export default function CustomerSearch({

    selectedCustomer,
    setSelectedCustomer,
    onCreateCustomer

}) {

    const [search, setSearch] = useState("");

    const [results, setResults] = useState([]);

    const [loading, setLoading] = useState(false);

    useEffect(() => {

        if (search.length < 2) return;

        const controller = new AbortController();

        const timeout = setTimeout(async () => {

            setLoading(true);

            try {

                const { data } = await axios.get(

                    `/api/customers/search?search=${encodeURIComponent(search)}`,
                    { signal: controller.signal }
                );
                if (!controller.signal.aborted) setResults(data);
            } catch {
                if (!controller.signal.aborted) setResults([]);
            } finally {
                if (!controller.signal.aborted) setLoading(false);
            }

        }, 250);

        return () => {
            clearTimeout(timeout);
            controller.abort();
        };

    }, [search]);

    return (

        <div className="relative w-full max-w-xl mb-5">

            {

                selectedCustomer ?

                <div className="
                    flex
                    items-center
                    justify-between
                    rounded-lg
                    px-4
                    py-3
                    rounded-md
                                            border
                                            border-gray-600
                                            bg-gray-900
                                            py-3
                                            px-4
                                            text-white
                                            outline-none
                                            focus:border-blue-500
                                            focus:ring-1
                                            focus:ring-blue-500
                ">

                    <div>

                        <div className="font-medium">

                            {

                                selectedCustomer.companyName || selectedCustomer.company ||

                                customerDisplayName(selectedCustomer)

                            }

                        </div>

                        <div className="text-sm text-gray-400">

                            {selectedCustomer.city}

                        </div>

                    </div>

                    <button

                        type="button"

                        onClick={() => {

                            setSelectedCustomer(null);

                            setSearch("");

                        }}

                        className="text-red-400 hover:text-red-300"

                    >

                        ✕

                    </button>

                </div>

                :

                <>

                    <input

                        value={search}

                        onChange={event => {
                            setResults([]);
                            setLoading(false);
                            setSearch(event.target.value);
                        }}

                        onKeyDown={event => {
                            if (event.key === "Enter") event.preventDefault();
                        }}
                        aria-label="Kunde suchen"
                        placeholder="Kunde suchen..."

                        className="
                                            w-full
                                            rounded-md
                                            border
                                            border-gray-600
                                            bg-gray-900
                                            py-3
                                            px-4
                                            text-white
                                            outline-none
                                            focus:border-blue-500
                                            focus:ring-1
                                            focus:ring-blue-500
                                        "   

                    />

                    {onCreateCustomer && (
                        <button
                            type="button"
                            onClick={onCreateCustomer}
                            className="mt-2 rounded-md border border-blue-800 px-3 py-2 text-sm text-blue-300 hover:bg-blue-950"
                        >
                            + Neuen Kunden erstellen
                        </button>
                    )}

                    {

                        loading &&

                        <div className="
                            absolute
                            right-4
                            top-3
                            text-sm
                            text-gray-400
                        ">

                            Suche...

                        </div>

                    }

                    {

                        results.length > 0 &&

                        <div className="
                            absolute
                            left-0
                            right-0
                            top-full
                            z-50
                            mt-2
                            max-h-80
                            overflow-y-auto
                            rounded-lg
                            border
                            border-gray-700
                            bg-gray-800
                            shadow-xl
                        ">

                            {

                                results.map(customer => (

                                    <button

                                        type="button"

                                        key={customer.id}

                                        onClick={() => {

                                            setSelectedCustomer(customer);

                                            setResults([]);

                                            setSearch("");

                                        }}

                                        className="
                                            w-full
                                            border-b
                                            border-gray-700
                                            px-4
                                            py-3
                                            text-left
                                            hover:bg-gray-700
                                        "

                                    >

                                        <div className="font-medium">

                                            {

                                                customer.company ||

                                                customerDisplayName(customer)

                                            }

                                        </div>

                                        <div className="
                                            text-sm
                                            text-gray-400
                                        ">

                                            {customer.city}

                                        </div>

                                    </button>

                                ))

                            }

                        </div>

                    }

                </>

            }

        </div>

    );

}
