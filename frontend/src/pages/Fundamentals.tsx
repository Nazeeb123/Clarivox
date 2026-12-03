import Questions, { type QuestionConfig } from "./Questions";

export const FUNDAMENTALS_CONFIG: QuestionConfig = {
  label: "Computer fundamentals",
  heading: "DBMS, OS, networks, OOP and system design",
  kicker: "How to practise",
  ringKey: "fundamentals",
  ringTitle: "Computer fundamentals",
  defaultSection: "dbms",
  sections: [
    { id: "dbms", label: "DBMS", hint: "Keys, normalisation, SQL, transactions, locks and indexes", count: 100 },
    { id: "os", label: "Operating systems", hint: "Processes, threads, scheduling, memory, deadlocks and synchronisation", count: 100 },
    { id: "cn", label: "Computer networks", hint: "OSI and TCP/IP layers, addressing, TCP and UDP, DNS, HTTP and routing", count: 100 },
    { id: "oop", label: "OOP", hint: "The four pillars, SOLID principles and terms interviewers mix up", count: 100 },
    { id: "system-design", label: "System design", hint: "Scaling, caching, queues, consistency and failure handling", count: 100 },
  ],
  intro: {
    dbms: "Keys, normalisation, SQL, transactions and indexing. Product-company interviews ask these early, so read every explanation, even for answers you got right.",
    os: "Processes, threads, scheduling, memory and synchronisation. For each idea, be ready to explain it with one example in your own words.",
    cn: "Layers, addressing, TCP vs UDP, DNS and HTTP. When a question feels vague, picture the packet moving down and up the layer stack.",
    oop: "Pillars, SOLID and the difference between related terms. Interviewers often follow up with 'give me an example', so practise that too.",
    "system-design": "Scaling, caching, queues, consistency and failure handling. Start with requirements and rough numbers before you name any component.",
  },
};

export default function Fundamentals({ initialSection = FUNDAMENTALS_CONFIG.defaultSection }: { initialSection?: string }) {
  return <Questions config={FUNDAMENTALS_CONFIG} initialSection={initialSection} />;
}