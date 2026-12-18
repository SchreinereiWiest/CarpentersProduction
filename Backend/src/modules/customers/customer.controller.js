import prisma from "../../infrastructure/database/prisma.js";
import {
    customerAddressData, customerAddressId, customerContactData, firstCustomerAddress
} from "./customer-contact.validation.js";

const customerOrderBy = [
    { lastName: "asc" },
    { firstName: "asc" }
];

const customerListInclude = {
    addresses: {
        where: { deletedAt: null },
        orderBy: { createdAt: "asc" }
    }
};

export const getCustomerDisplayStatus = (projects = []) => {
    const existingProjects = projects.filter(project => !project.deletedAt);

    return existingProjects.length > 0
        && existingProjects.every(project => project.status === "archive")
        ? "inactive"
        : "active";
};

export const createCustomerDisplayStatusWhere = status => {
    if (status === "inactive") {
        return {
            projects: {
                some: { deletedAt: null },
                none: {
                    deletedAt: null,
                    status: { not: "archive" }
                }
            }
        };
    }

    return {
        OR: [
            { projects: { none: { deletedAt: null } } },
            {
                projects: {
                    some: {
                        deletedAt: null,
                        status: { not: "archive" }
                    }
                }
            }
        ]
    };
};

function customerSaveError(res, error) {
    if (error.statusCode) {
        return res.status(error.statusCode).json({ message: error.message, field: error.field });
    }
    if (error.code === "P2025" || error.code === "P2034") {
        return res.status(409).json({ message: "Der Kontakt wurde parallel geändert. Bitte neu laden und erneut speichern." });
    }
    console.error("Kontakt konnte nicht gespeichert werden:", error);
    return res.status(500).json({ message: "Der Kontakt konnte nicht gespeichert werden." });
}

export const newcustomer = async (req, res) => {
    try {
        const body = req.body ?? {};
        const data = customerContactData(body);
        customerAddressId(body.preferredPostalAddressId, "preferredPostalAddressId", []);
        const { address, preferred } = firstCustomerAddress(body);
        const customer = await prisma.$transaction(async transaction => {
            const created = await transaction.customer.create({
                data: {
                    ...data,
                    customerStatus: "active",
                    ...(address && { addresses: { create: { ...address, tenantId: req.tenant.id } } })
                },
                include: customerListInclude
            });
            if (!preferred) return created;
            return transaction.customer.update({
                where: { id: created.id },
                data: { preferredPostalAddressId: created.addresses[0].id },
                include: customerListInclude
            });
        });
        return res.status(201).json(customer);
    } catch (error) {
        return customerSaveError(res, error);
    }
};

export const getCustomers = async (req, res) => {
  try {
    const page = Math.max(Number.parseInt(req.query.page, 10) || 1, 1);
    const limit = 20;
    const skip = (page - 1) * limit;
    const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 120) : "";
    const status = req.query.status;
    const type = req.query.type;
    const company = { AND: [{ companyName: { not: null } }, { companyName: { not: "" } }] };
    const contactFilters = search ? search.split(/\s+/).map(term => ({
      OR: ["firstName", "lastName", "name2", "companyName", "customerNumber", "email"].map(field => ({
        [field]: { contains: term, mode: "insensitive" },
      })),
    })) : [];
    if (type === "company") contactFilters.push(company);
    if (type === "person") contactFilters.push({ OR: [{ companyName: null }, { companyName: "" }] });

    const customerWhere = { deletedAt: null, AND: contactFilters };
    const activeWhere = { ...customerWhere, ...createCustomerDisplayStatusWhere("active") };
    const inactiveWhere = { ...customerWhere, ...createCustomerDisplayStatusWhere("inactive") };

    const [activeCustomersCount, inactiveCustomersCount] = await Promise.all([
      status === "inactive" ? 0 : prisma.customer.count({ where: activeWhere }),
      status === "active" ? 0 : prisma.customer.count({ where: inactiveWhere }),
    ]);
    const totalCustomers = activeCustomersCount + inactiveCustomersCount;
    const activeTake = skip < activeCustomersCount
      ? Math.min(limit, activeCustomersCount - skip)
      : 0;
    const activeCustomers = activeTake > 0
      ? await prisma.customer.findMany({
          where: activeWhere,
          orderBy: customerOrderBy,
          skip,
          take: activeTake,
          include: customerListInclude,
        })
      : [];

    const inactiveTake = Math.min(limit - activeCustomers.length, inactiveCustomersCount);
    const inactiveSkip = Math.max(skip - activeCustomersCount, 0);
    const inactiveCustomers = inactiveTake > 0
      ? await prisma.customer.findMany({
          where: inactiveWhere,
          orderBy: customerOrderBy,
          skip: inactiveSkip,
          take: inactiveTake,
          include: customerListInclude,
        })
      : [];

    const customers = [
      ...activeCustomers.map(customer => ({
        ...customer,
        customerStatus: "active",
      })),
      ...inactiveCustomers.map(customer => ({
        ...customer,
        customerStatus: "inactive",
      })),
    ];

    res.status(200).json({
      customers,
      currentPage: page,
      totalPages: Math.ceil(totalCustomers / limit),
      totalCustomers,
    });
  } catch (error) {
    console.error(error);

    res.status(500).json({
      error: "Internal server error",
    });
  }
};


export const updateCustomer = async (req, res) => {
    try {
        const body = req.body ?? {};
        const customer = await prisma.$transaction(async transaction => {
            const existing = await transaction.customer.findFirst({
                where: { id: req.params.id, deletedAt: null },
                include: customerListInclude
            });
            if (!existing) return null;

            const data = customerContactData(body, existing);
            const addressId = customerAddressId(body.addressId, "addressId", existing.addresses);
            const preferredPostalAddressId = customerAddressId(
                body.preferredPostalAddressId, "preferredPostalAddressId", existing.addresses
            );

            if (addressId) {
                await transaction.customerAddress.update({
                    where: { id: addressId, customerId: existing.id, deletedAt: null },
                    data: customerAddressData(body)
                });
            }

            return transaction.customer.update({
                where: { id: existing.id, deletedAt: null },
                data: { ...data, preferredPostalAddressId },
                include: customerListInclude
            });
        }, { isolationLevel: "Serializable" });
        if (!customer) return res.status(404).json({ message: "Kontakt nicht gefunden." });
        return res.json(customer);
    } catch (error) {
        return customerSaveError(res, error);
    }
};

export const getCustomerInfo = async (req, res) => {
  try {

   const customer = await prisma.customer.findUnique({
  where: {
    id: req.params.id,
    deletedAt: null,
  },
  include: {
    ...customerListInclude,
    paperlessDocuments: {
      orderBy: { linkedAt: "desc" }
    },
  },
});

    res.status(200).json({
      customer
    });
  } catch (error) {
    console.error(error);

    res.status(500).json({
      error: "Internal server error",
    });
  }
};

export const createCustomerSearchQuery = (user, search) => {
    const mayViewContactData = ["admin", "manager"].includes(user?.role);
    const nameFilters = [
        {
            firstName: {
                contains: search,
                mode: "insensitive"
            }
        },
        {
            lastName: {
                contains: search,
                mode: "insensitive"
            }
        }
    ];

    return {
        where: {
            deletedAt: null,
            OR: mayViewContactData
                ? [
                    ...nameFilters,
                    ...["companyName", "name2"].map(field => ({
                        [field]: { contains: search, mode: "insensitive" }
                    }))
                ]
                : nameFilters
        },
        orderBy: customerOrderBy,
        take: 15,
        ...(mayViewContactData ? {} : {
            select: {
                id: true,
                firstName: true,
                lastName: true
            }
        })
    };
};


export const searchCustomers = async (req, res) => {

    try {

        const search = String(req.query.search ?? "").trim();

        if (search.length < 2) {
            return res.status(200).json([]);
        }

        const includeDisplayStatus = req.query.includeDisplayStatus === "true"
            && ["admin", "manager"].includes(req.user?.role);
        const customers = await prisma.customer.findMany({
            ...createCustomerSearchQuery(req.user, search),
            ...(includeDisplayStatus ? {
                include: {
                    ...customerListInclude,
                    projects: {
                        where: { deletedAt: null },
                        select: { status: true }
                    }
                }
            } : {})
        });

        if (includeDisplayStatus) {
            const customersWithStatus = customers
                .map(({ projects, ...customer }) => ({
                    ...customer,
                    customerStatus: getCustomerDisplayStatus(projects)
                }))
                .sort((first, second) => (
                    Number(first.customerStatus === "inactive")
                    - Number(second.customerStatus === "inactive")
                ));

            return res.status(200).json(customersWithStatus);
        }

        res.status(200).json(customers);

    }

    catch (error) {

        console.error(error);

        res.status(500).json({
            error: "Internal server error"
        });

    }

};
