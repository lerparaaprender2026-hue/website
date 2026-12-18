import { useEffect, useId, useRef, useState, type ClipboardEvent as ReactClipboardEvent, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  BookOpen,
  BookPlus,
  Check,
  ChevronDown,
  DoorOpen,
  Eye,
  EyeOff,
  Fingerprint,
  History,
  LibraryBig,
  LockKeyhole,
  Mail,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Trash2,
  UserRound,
  UsersRound,
  X,
} from "lucide-react";
import { api, post, type ActivityLog, type AuthUser, type Book, type BookInput, type LibrarySettings, type LoanOverview, type LoanRecord, type LoanRequest, type Member, type SystemLog } from "./api.ts";
import { applyLookupSelection, type ImportField, type LookupResult } from "./book-lookup.ts";
import { isValidDegree } from "../shared/degree.ts";

type Page = "catalog" | "books" | "members" | "logs" | "settings" | "profile";
type Session = { user: AuthUser; session: { id: string; expiresAt: string } };
type Notice = { kind: "success" | "error"; text: string };

function normalizePhoneDigits(value: string): string {
  return value.replace(/\D/g, "");
}

function isValidBrazilianPhone(value: string): boolean {
  if (!value.trim()) return true;
  const digits = normalizePhoneDigits(value);
  if (digits.length !== 10 && digits.length !== 11) return false;
  const ddd = Number(digits.slice(0, 2));
  if (ddd < 11 || ddd > 99) return false;
  if (digits.length === 11) return /^9\d{8}$/.test(digits.slice(2));
  return /^[2-9]\d{7}$/.test(digits.slice(2));
}

function formatBrazilianPhoneInput(value: string): string {
  const digits = value.replace(/\D/g, "").slice(0, 11);
  if (!digits) return "";
  if (digits.length <= 2) return `(${digits}`;
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
}

function PhoneInput({ name, defaultValue = "", required = false, placeholder = "(11) 99999-9999", autoComplete }: {
  name: string;
  defaultValue?: string;
  required?: boolean;
  placeholder?: string;
  autoComplete?: string;
}) {
  const [value, setValue] = useState(formatBrazilianPhoneInput(defaultValue));
  return <input name={name} type="tel" inputMode="numeric" autoComplete={autoComplete} value={value} required={required}
    maxLength={15} placeholder={placeholder}
    onChange={(event) => setValue(formatBrazilianPhoneInput(event.target.value))} />;
}

function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [page, setPage] = useState<Page>("catalog");
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [books, setBooks] = useState<Book[]>([]);
  const [loanOverview, setLoanOverview] = useState<LoanOverview>({ requests: [], loans: [], availability: [] });
  const [loansLoading, setLoansLoading] = useState(false);
  const [loanError, setLoanError] = useState<string | null>(null);
  const loanLoadSequence = useRef(0);
  const [members, setMembers] = useState<Member[]>([]);
  const [activities, setActivities] = useState<ActivityLog[]>([]);
  const [systemLogs, setSystemLogs] = useState<SystemLog[]>([]);
  const [libraryName, setLibraryName] = useState("Acervo");
  const [defaultCoverUrl, setDefaultCoverUrl] = useState("");
  const [loanDurationDays, setLoanDurationDays] = useState(30);
  const [dailyFineAmount, setDailyFineAmount] = useState(1);
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const [catalogEditBook, setCatalogEditBook] = useState<Book | null>(null);
  const [historyMember, setHistoryMember] = useState<{ id: string; name: string } | null>(null);
  const [loanBusy, setLoanBusy] = useState(false);
  const isAdmin = session?.user.role === "admin";

  async function loadSession() {
    const data = await api<Session | null>("/api/auth/get-session");
    setSession(data);
    return data;
  }

  async function loadBooks() {
    setBooks(await api<Book[]>("/api/books"));
  }

  async function loadLoans(silent = false) {
    const sequence = ++loanLoadSequence.current;
    if (!silent) setLoansLoading(true);
    try {
      const data = await api<LoanOverview>("/api/loans");
      if (sequence === loanLoadSequence.current) {
        setLoanOverview(data);
        setLoanError(null);
      }
    } catch (error) {
      if (sequence === loanLoadSequence.current) {
        setLoanError(error instanceof Error ? error.message : "Não foi possível consultar os empréstimos.");
      }
      throw error;
    } finally {
      if (sequence === loanLoadSequence.current) setLoansLoading(false);
    }
  }

  function clearLoans() {
    loanLoadSequence.current += 1;
    setLoanOverview({ requests: [], loans: [], availability: [] });
    setLoanError(null);
    setLoansLoading(false);
  }

  async function loadActivities() {
    setActivities(await api<ActivityLog[]>("/api/activity"));
  }

  async function loadSystemLogs() {
    setSystemLogs(await api<SystemLog[]>("/api/system-logs"));
  }

  async function loadSettings() {
    const data = await api<LibrarySettings>("/api/settings");
    setLibraryName(data.libraryName);
    setDefaultCoverUrl(data.defaultCoverUrl || "");
    setLoanDurationDays(data.loanDurationDays);
    setDailyFineAmount(data.dailyFineAmount);
  }

  async function updateLibrarySettings(values: Partial<LibrarySettings>) {
    const data = await api<LibrarySettings>("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(values),
    });
    setLibraryName(data.libraryName);
    setDefaultCoverUrl(data.defaultCoverUrl || "");
    setLoanDurationDays(data.loanDurationDays);
    setDailyFineAmount(data.dailyFineAmount);
    return data;
  }

  async function saveLibraryName(libraryName: string) {
    const data = await updateLibrarySettings({ libraryName });
    setLibraryName(data.libraryName);
    setNotice({ kind: "success", text: "Nome da biblioteca atualizado." });
  }

  async function saveDefaultCoverUrl(defaultCoverUrl: string) {
    const data = await updateLibrarySettings({ defaultCoverUrl });
    setDefaultCoverUrl(data.defaultCoverUrl || "");
    setNotice({ kind: "success", text: "Imagem padrão dos livros atualizada." });
  }

  async function saveLoanDuration(days: number) {
    await updateLibrarySettings({ loanDurationDays: days });
    setNotice({ kind: "success", text: "Prazo de empréstimo atualizado." });
  }

  async function saveDailyFine(amount: number) {
    await updateLibrarySettings({ dailyFineAmount: amount });
    setNotice({ kind: "success", text: "Multa diária atualizada." });
  }

  async function loadMembers() {
    const data = await api<{ users: Member[] }>("/api/auth/admin/list-users?limit=100&sortBy=createdAt&sortDirection=desc");
    setMembers(data.users);
  }

  useEffect(() => {
    void loadSession()
      .then((current) => (current ? Promise.all([loadBooks(), loadSettings()]) : undefined))
      .catch(() => setSession(null))
      .finally(() => setCheckingSession(false));
  }, []);

  useEffect(() => {
    if (session && page === "members" && isAdmin) {
      void loadMembers().catch((error: Error) => setNotice({ kind: "error", text: error.message }));
    }
    if (session && page === "logs" && isAdmin) {
      void Promise.all([loadActivities(), loadSystemLogs()])
        .catch((error: Error) => setNotice({ kind: "error", text: error.message }));
    }
  }, [page, session, isAdmin]);

  useEffect(() => {
    if (!session) {
      clearLoans();
      return;
    }
    if (page !== "catalog" && !(page === "books" && isAdmin)) return;
    void loadLoans().catch(report);
    if (page !== "catalog") return;
    const refresh = () => {
      if (document.visibilityState === "visible") {
        void Promise.all([loadBooks(), loadLoans(true)]).catch(report);
      }
    };
    const interval = window.setInterval(refresh, 30_000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [session?.user.id, page, isAdmin]);

  useEffect(() => {
    if (!settingsDirty) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [settingsDirty]);

  function report(error: unknown) {
    setNotice({ kind: "error", text: error instanceof Error ? error.message : "Ocorreu um erro." });
  }

  function openMemberHistory(id: string, name: string) {
    setHistoryMember({ id, name });
  }

  function navigateTo(nextPage: Page) {
    if (nextPage === page) return;
    if (page === "settings" && settingsDirty && !window.confirm("Descartar as alterações não salvas?")) return;
    setSettingsDirty(false);
    setPage(nextPage);
  }

  async function signIn(cin: string, password: string) {
    await api("/api/auth/sign-in/username", post("/api/auth/sign-in/username", { username: cin, password }));
    const current = await loadSession();
    if (current) await loadBooks();
    setNotice({ kind: "success", text: "Bem-vindo de volta ao acervo." });
  }

  async function signUp(input: { name: string; email: string; phone: string; cin: string; password: string }) {
    await api("/api/auth/sign-up/email", post("/api/auth/sign-up/email", {
      name: input.name,
      email: input.email,
      password: input.password,
      username: input.cin,
      phone: input.phone,
    }));
    const current = await loadSession();
    if (current) await loadBooks();
    setNotice({ kind: "success", text: "Cadastro concluído. Seu acesso já está ativo." });
  }

  async function signOut() {
    if (settingsDirty && !window.confirm("Descartar as alterações não salvas e sair?")) return;
    try {
      await api("/api/auth/sign-out", post("/api/auth/sign-out"));
    } finally {
      setSession(null);
      setBooks([]);
      setMembers([]);
      clearLoans();
      setSettingsDirty(false);
      setPage("catalog");
    }
  }

  async function saveBook(input: BookInput, book?: Book) {
    setBusy(true);
    try {
      await api(book ? `/api/books/${book.id}` : "/api/books", {
        method: book ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      setNotice({ kind: "success", text: book ? "Livro atualizado." : "Livro adicionado ao acervo." });
      await Promise.all([loadBooks(), loadLoans()]).catch((error: unknown) => {
        setNotice({
          kind: "error",
          text: `${book ? "Livro atualizado" : "Livro cadastrado"} no servidor, mas não foi possível atualizar toda a lista. ${error instanceof Error ? error.message : ""}`.trim(),
        });
      });
    } catch (error) {
      report(error);
      throw error;
    } finally {
      setBusy(false);
    }
  }

  async function removeBook(book: Book) {
    if (!window.confirm(`Remover “${book.title}” do acervo?`)) return false;
    setBusy(true);
    try {
      await api(`/api/books/${book.id}`, { method: "DELETE" });
      await loadBooks();
      setNotice({ kind: "success", text: "Livro removido." });
      return true;
    } catch (error) {
      report(error);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function mutateLoan(path: string, init: RequestInit, successMessage: string) {
    if (loanBusy) return;
    setLoanBusy(true);
    let response: { message?: string };
    try {
      response = await api<{ message?: string }>(path, init);
    } catch (error) {
      report(error);
      setLoanBusy(false);
      return;
    }
    try {
      await loadLoans();
      setNotice({ kind: "success", text: response.message || successMessage });
    } catch {
      setNotice({
        kind: "error",
        text: `${response.message || successMessage} O servidor confirmou a operação, mas não foi possível atualizar a lista. Tente atualizá-la.`,
      });
    } finally {
      setLoanBusy(false);
    }
  }

  function requestLoan(book: Book) {
    return mutateLoan("/api/loans/requests", post("/api/loans/requests", { bookId: book.id }), "Solicitação enviada com sucesso!");
  }

  function decideLoanRequest(request: LoanRequest, decision: "approve" | "reject") {
    return mutateLoan(
      `/api/loans/requests/${request.id}/decision`,
      post(`/api/loans/requests/${request.id}/decision`, { decision }),
      decision === "approve" ? "Empréstimo aprovado." : "Solicitação recusada.",
    );
  }

  function requestLoanReturn(loan: LoanRecord) {
    return mutateLoan(`/api/loans/${loan.id}/return-request`, post(`/api/loans/${loan.id}/return-request`), "Solicitação de devolução enviada.");
  }

  function confirmLoanReturn(loan: LoanRecord) {
    return mutateLoan(`/api/loans/${loan.id}/return-confirmation`, post(`/api/loans/${loan.id}/return-confirmation`), "Devolução confirmada.");
  }

  async function addMember(input: { name: string; email: string; cin: string; phone: string; password: string }) {
    await api("/api/auth/admin/create-user", post("/api/auth/admin/create-user", {
      name: input.name,
      email: input.email,
      password: input.password,
      role: "user",
      data: { username: input.cin, phone: input.phone, degree: 0 },
    }));
    await loadMembers();
    setNotice({ kind: "success", text: "Pessoa cadastrada como usuária." });
  }

  async function toggleRole(member: Member): Promise<string | null> {
    const nextRole = member.role === "admin" ? "user" : "admin";
    if (member.role === "admin" && members.filter((item) => item.role === "admin").length <= 1) {
      return "Mantenha pelo menos uma conta administradora.";
    }
    try {
      await api(`/api/users/${member.id}/role`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: nextRole }),
      });
      if (member.id === session?.user.id && nextRole === "user") {
        setSession((current) => current
          ? { ...current, user: { ...current.user, role: "user" } }
          : current);
        setPage("catalog");
        setNotice({ kind: "success", text: "Sua função foi alterada. Agora você pode solicitar livros conforme seu grau." });
        return null;
      }
      await loadMembers();
      setNotice({ kind: "success", text: `Papel alterado para ${nextRole}.` });
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : "Não foi possível alterar a função.";
    }
  }

  async function updateDegree(member: Member, degree: number) {
    await api(`/api/users/${member.id}/degree`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ degree }),
    });
    setNotice({ kind: "success", text: `Grau de ${member.name} atualizado para ${degree}.` });
    try {
      await loadMembers();
    } catch (error) {
      setNotice({
        kind: "error",
        text: `O servidor salvou o grau ${degree}, mas a lista de pessoas não foi atualizada. ${error instanceof Error ? error.message : ""}`.trim(),
      });
    }
  }

  async function updatePhone(member: Member, phone: string) {
    await api(`/api/users/${member.id}/phone`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone }),
    });
    await loadMembers();
    setNotice({ kind: "success", text: `Telefone de ${member.name} atualizado.` });
  }

  async function resetPassword(member: Member, password: string) {
    await api("/api/auth/admin/set-user-password", post("/api/auth/admin/set-user-password", {
      userId: member.id,
      newPassword: password,
    }));
    setNotice({ kind: "success", text: "Senha redefinida." });
  }

  async function removeMember(member: Member) {
    if (member.id === session?.user.id) {
      setNotice({ kind: "error", text: "Você não pode remover sua própria conta nesta tela." });
      return;
    }
    if (member.role === "admin" && members.filter((item) => item.role === "admin").length <= 1) {
      setNotice({ kind: "error", text: "Mantenha pelo menos uma conta administradora." });
      return;
    }
    if (!window.confirm(`Excluir a conta de ${member.name}?`)) return;
    try {
      await api("/api/auth/admin/remove-user", post("/api/auth/admin/remove-user", { userId: member.id }));
      await loadMembers();
      setNotice({ kind: "success", text: "Conta removida." });
    } catch (error) {
      report(error);
    }
  }

  if (checkingSession) return <div className="boot-screen"><LibraryBig size={28} /><span>Preparando o acervo</span></div>;
  if (!session) return <SignIn onSignIn={signIn} onSignUp={signUp} notice={notice} clearNotice={() => setNotice(null)} />;

  const filteredBooks = books.filter((book) => `${book.title} ${book.author} ${book.isbn ?? ""} ${book.publisher ?? ""} ${book.description ?? ""}`.toLowerCase().includes(query.toLowerCase()));
  const pageTitle = { catalog: "Livros", books: "Gerenciar livros", members: "Pessoas", logs: "Atividade", settings: "Configurações da Biblioteca", profile: "Meu perfil" }[page];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#catalog" onClick={(event) => { event.preventDefault(); navigateTo("catalog"); }}>
          <span className="brand-mark"><LibraryBig size={20} /></span>
          <span><strong>{libraryName}</strong><small>biblioteca privada</small></span>
        </a>
        <div className="side-label">ESPAÇO DE LEITURA</div>
        <nav className="side-nav" aria-label="Navegação principal">
          <NavButton active={page === "catalog"} icon={<BookOpen size={18} />} onClick={() => navigateTo("catalog")}>Livros</NavButton>
          {isAdmin && <>
            <div className="side-label side-label-admin">ADMINISTRAÇÃO</div>
            <NavButton active={page === "books"} icon={<BookPlus size={18} />} onClick={() => navigateTo("books")}>Gerenciar livros</NavButton>
            <NavButton active={page === "members"} icon={<UsersRound size={18} />} onClick={() => navigateTo("members")}>Pessoas</NavButton>
            <NavButton active={page === "logs"} icon={<History size={18} />} onClick={() => navigateTo("logs")}>Registros</NavButton>
            <NavButton active={page === "settings"} icon={<Settings size={18} />} onClick={() => navigateTo("settings")}>Configurações</NavButton>
          </>}
          <div className="side-label side-label-admin">CONTA</div>
          <NavButton active={page === "profile"} icon={<UserRound size={18} />} onClick={() => navigateTo("profile")}>Meu perfil</NavButton>
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-note"><span className="note-dot" /> Acervo atualizado <span>agora</span></div>
          <button className="account-chip" onClick={() => navigateTo("profile")}>
            <span className="avatar">{initials(session.user.name)}</span>
            <span className="account-copy"><strong>{session.user.name}</strong><small>{isAdmin ? "Administradora" : "Leitora"}</small></span>
            <ChevronDown size={15} />
          </button>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumb"><span>{libraryName}</span><span className="breadcrumb-slash">/</span><strong>{pageTitle}</strong></div>
          <div className="topbar-actions">
            <button className="icon-button" title="Sair da conta" onClick={() => void signOut()}><DoorOpen size={18} /></button>
          </div>
        </header>

        {notice && <div className={`notice notice-${notice.kind}`} role="status"><span>{notice.text}</span><button aria-label="Fechar aviso" onClick={() => setNotice(null)}><X size={15} /></button></div>}

        <div className="page-content">
          {page === "catalog" && <CatalogPage
            books={filteredBooks}
            total={books.length}
            query={query}
            setQuery={setQuery}
            isAdmin={isAdmin}
            currentUserId={session.user.id}
            currentUserDegree={isValidDegree(session.user.degree) ? session.user.degree : 0}
            defaultCoverUrl={defaultCoverUrl}
            loanOverview={loanOverview}
            loansLoading={loansLoading}
            loanError={loanError}
            loanBusy={loanBusy}
            managementBusy={busy}
            onRequestLoan={requestLoan}
            onDecideRequest={decideLoanRequest}
            onRequestReturn={requestLoanReturn}
            onConfirmReturn={confirmLoanReturn}
            onEditBook={setCatalogEditBook}
            onDeleteBook={removeBook}
            onRefreshLoans={() => void loadLoans().catch(report)}
            onViewMember={openMemberHistory}
          />}
          {page === "books" && isAdmin && <BooksPage books={books} loanOverview={loanOverview} defaultCoverUrl={defaultCoverUrl} onSave={saveBook} onDelete={removeBook} busy={busy} onViewMember={openMemberHistory} />}
          {page === "members" && isAdmin && <MembersPage members={members} currentUser={session.user} onAdd={addMember} onRole={toggleRole} onDegree={updateDegree} onPhone={updatePhone} onDelete={removeMember} onResetPassword={resetPassword} onViewMember={openMemberHistory} />}
          {page === "logs" && isAdmin && <LogsPage logs={activities} systemLogs={systemLogs} onRefresh={() => void Promise.all([loadActivities(), loadSystemLogs()]).catch((error: Error) => report(error))} />}
          {page === "settings" && isAdmin && <LibrarySettingsPage
            libraryName={libraryName}
            defaultCoverUrl={defaultCoverUrl}
            loanDurationDays={loanDurationDays}
            dailyFineAmount={dailyFineAmount}
            onSaveLibraryName={saveLibraryName}
            onSaveDefaultCoverUrl={saveDefaultCoverUrl}
            onSaveLoanDuration={saveLoanDuration}
            onSaveDailyFine={saveDailyFine}
            onUnsavedChange={setSettingsDirty}
          />}
          {page === "profile" && <ProfilePage user={session.user} defaultCoverUrl={defaultCoverUrl} onPhoneChange={async (phone) => {
            await api("/api/users/me/phone", {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ phone }),
            });
            await loadSession();
            setNotice({ kind: "success", text: "Telefone atualizado." });
          }} onPasswordChange={async (currentPassword, newPassword) => {
            await api("/api/auth/change-password", post("/api/auth/change-password", { currentPassword, newPassword }));
            setNotice({ kind: "success", text: "Sua senha foi alterada." });
          }} />}
        </div>
        {catalogEditBook && <BookDialog
          book={catalogEditBook}
          busy={busy}
          onClose={() => setCatalogEditBook(null)}
          onSave={async (input) => {
            await saveBook(input, catalogEditBook);
            setCatalogEditBook(null);
          }}
        />}
        {historyMember && <MemberHistoryDialog
          member={historyMember}
          defaultCoverUrl={defaultCoverUrl}
          onClose={() => setHistoryMember(null)}
        />}
        <footer className="page-footer"><span>ACERVO COMUNITÁRIO</span><span>Um lugar para cada história.</span></footer>
      </main>
    </div>
  );
}

function SignIn({ onSignIn, onSignUp, notice, clearNotice }: {
  onSignIn: (cin: string, password: string) => Promise<void>;
  onSignUp: (input: { name: string; email: string; phone: string; cin: string; password: string }) => Promise<void>;
  notice: Notice | null;
  clearNotice: () => void;
}) {
  const [registering, setRegistering] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      if (registering) {
        const phone = String(form.get("phone"));
        if (!isValidBrazilianPhone(phone)) {
          setError("Informe um telefone brasileiro válido com DDD.");
          return;
        }
      }
      setPending(true);
      setError("");
      if (registering) {
        await onSignUp({
          name: String(form.get("name")),
          email: String(form.get("email")),
          phone: String(form.get("phone")),
          cin: String(form.get("cin")),
          password: String(form.get("password")),
        });
      } else {
        await onSignIn(String(form.get("cin")), String(form.get("password")));
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Não foi possível entrar.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="public-auth">
      <header className="public-auth-header">
        <span className="public-mark" aria-hidden="true"><LibraryBig size={22} /></span>
        <div className="auth-switch"><span>{registering ? "Já tem acesso?" : "Primeira visita?"}</span><button onClick={() => { setRegistering(!registering); setError(""); clearNotice(); }}>{registering ? "Entrar" : "Criar conta"}</button></div>
      </header>
      <main className="public-auth-main">
        <section className="public-welcome">
          <span className="public-book-icon"><BookOpen size={25} /></span>
          <h1>Um lugar para cada história, leituras que ficam com você.</h1>
          <p>Encontre seu próximo livro.</p>
        </section>
        <section className="public-auth-card">
          <div className="auth-form-wrap">
            <span className="form-kicker">{registering ? "CRIAR ACESSO" : "BEM-VINDA DE VOLTA"}</span>
            <h2>{registering ? "Comece por aqui." : "Entre no acervo."}</h2>
            {(error || notice?.kind === "error") && <div className="form-error" role="alert">{error || notice?.text}</div>}
            <form onSubmit={(event) => void submit(event)} className="auth-form">
              {registering && <>
                <FormField label="Nome completo" icon={<UserRound size={17} />}><input name="name" autoComplete="name" required placeholder="Como podemos chamar você?" /></FormField>
                <FormField label="E-mail" icon={<Mail size={17} />}><input name="email" type="email" autoComplete="email" required placeholder="voce@exemplo.com" /></FormField>
                <FormField label="Telefone" icon={<span className="phone-icon">#</span>}><PhoneInput name="phone" autoComplete="tel" /></FormField>
              </>}
              <FormField label="CIM · 6 dígitos" icon={<Fingerprint size={17} />}>
                <input name="cin" inputMode="numeric" pattern="[0-9]{6}" minLength={6} maxLength={6} autoComplete="username" required placeholder="000000" />
              </FormField>
              <FormField label="Senha" icon={<LockKeyhole size={17} />}>
                <input name="password" type={showPassword ? "text" : "password"} autoComplete={registering ? "new-password" : "current-password"} minLength={8} required placeholder={registering ? "Mínimo de 8 caracteres" : "Sua senha"} />
                <button type="button" className="field-action" title={showPassword ? "Ocultar senha" : "Mostrar senha"} onClick={() => setShowPassword(!showPassword)}>{showPassword ? <EyeOff size={16} /> : <Eye size={16} />}</button>
              </FormField>
              <button className="primary-button auth-submit" disabled={pending}>{pending ? "Aguarde..." : registering ? "Criar meu acesso" : "Entrar no acervo"}<span>↗</span></button>
            </form>
            <div className="auth-footnote"><ShieldCheck size={15} /><span>Seus dados ficam protegidos.</span></div>
          </div>
        </section>
      </main>
    </div>
  );
}

function CatalogPage({
  books,
  total,
  query,
  setQuery,
  isAdmin,
  currentUserId,
  currentUserDegree,
  defaultCoverUrl,
  loanOverview,
  loansLoading,
  loanError,
  loanBusy,
  managementBusy,
  onRequestLoan,
  onDecideRequest,
  onRequestReturn,
  onConfirmReturn,
  onEditBook,
  onDeleteBook,
  onRefreshLoans,
  onViewMember,
}: {
  books: Book[];
  total: number;
  query: string;
  setQuery: (value: string) => void;
  isAdmin: boolean;
  currentUserId: string;
  currentUserDegree: number;
  defaultCoverUrl: string;
  loanOverview: LoanOverview;
  loansLoading: boolean;
  loanError: string | null;
  loanBusy: boolean;
  managementBusy: boolean;
  onRequestLoan: (book: Book) => Promise<void>;
  onDecideRequest: (request: LoanRequest, decision: "approve" | "reject") => Promise<void>;
  onRequestReturn: (loan: LoanRecord) => Promise<void>;
  onConfirmReturn: (loan: LoanRecord) => Promise<void>;
  onEditBook: (book: Book) => void;
  onDeleteBook: (book: Book) => Promise<boolean>;
  onRefreshLoans: () => void;
  onViewMember: (id: string, name: string) => void;
}) {
  const [format, setFormat] = useState<"all" | "physical" | "online">("all");
  const [section, setSection] = useState<"catalog" | "requests" | "loans">("catalog");
  const visible = books.filter((book) => format === "all" || book.format === format);
  const availability = new Map(loanOverview.availability.map((item) => [item.book_id, item.state]));
  const pendingRequests = loanOverview.requests.filter((request) => request.status === "pending").length;
  const activeLoans = loanOverview.loans.filter((loan) => !loan.returned_at).length;

  function decideRequest(request: LoanRequest, decision: "approve" | "reject") {
    const action = decision === "approve" ? "aprovar" : "recusar";
    if (!window.confirm(`Confirmar ${action} a solicitação de “${request.book_title}”?`)) return;
    void onDecideRequest(request, decision);
  }

  function confirmReturn(loan: LoanRecord) {
    if (!window.confirm(`Confirmar a devolução de “${loan.book_title}”? O empréstimo será encerrado.`)) return;
    void onConfirmReturn(loan);
  }

  return <>
    <section className="page-heading catalog-heading">
      <div><span className="eyebrow"><span /> ESTANTE ABERTA</span><h1>Livros.</h1><p>Consulte o catálogo, suas solicitações e os livros emprestados.</p></div>
      <div className="heading-count"><strong>{String(total).padStart(2, "0")}</strong><span>títulos<br />no acervo</span></div>
    </section>
    <div className="library-tabs" role="tablist" aria-label="Seções de livros">
      <button role="tab" aria-selected={section === "catalog"} className={section === "catalog" ? "active" : ""} onClick={() => setSection("catalog")}>Catálogo <span>{total}</span></button>
      <button role="tab" aria-selected={section === "requests"} className={section === "requests" ? "active" : ""} onClick={() => setSection("requests")}>Solicitações <span>{pendingRequests}</span></button>
      <button role="tab" aria-selected={section === "loans"} className={section === "loans" ? "active" : ""} onClick={() => setSection("loans")}>Emprestados <span>{activeLoans}</span></button>
    </div>
    {loanError && <div className="loan-error" role="alert"><span>{loanError}</span><button className="outline-button" onClick={onRefreshLoans}>Tentar novamente</button></div>}
    {section === "catalog" && <>
      <div className="catalog-toolbar">
        <label className="search-box"><Search size={18} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar por título, autor, editora ou descrição" /><kbd>⌘ K</kbd></label>
        <div className="format-filter" aria-label="Filtrar por formato">
          <button className={format === "all" ? "active" : ""} onClick={() => setFormat("all")}>Todos</button>
          <button className={format === "physical" ? "active" : ""} onClick={() => setFormat("physical")}>Físicos</button>
          <button className={format === "online" ? "active" : ""} onClick={() => setFormat("online")}>Online</button>
        </div>
      </div>
      <div className="section-bar"><span>{query || format !== "all" ? `${visible.length} RESULTADOS` : "TODAS AS LEITURAS"}</span><span>{isAdmin ? "VISÃO ADMINISTRATIVA" : "CATÁLOGO DA BIBLIOTECA"}</span></div>
      {visible.length === 0 ? <EmptyState title={query ? "Nenhum título encontrado" : "Nenhum livro neste filtro"} text={query ? "Tente buscar por outro termo." : isAdmin ? "Adicione o primeiro livro na área Gerenciar livros." : "Novos livros aparecerão aqui em breve."} /> :
        <div className="book-grid">{visible.map((book, index) => {
          const ownRequestPending = loanOverview.requests.some((request) => request.book_id === book.id && request.user_id === currentUserId && request.status === "pending");
          const ownLoanActive = loanOverview.loans.some((loan) => loan.book_id === book.id && loan.user_id === currentUserId && !loan.returned_at);
          return <BookCard
            key={book.id}
            book={book}
            index={index}
            defaultCoverUrl={defaultCoverUrl}
            availability={availability.get(book.id) ?? "available"}
            gradeAllowed={currentUserDegree >= book.minimum_degree}
            ownRequestPending={ownRequestPending}
            ownLoanActive={ownLoanActive}
            loanBusy={loanBusy}
            loanDisabled={loanBusy || loansLoading || Boolean(loanError)}
            loanError={loanError}
            isAdmin={isAdmin}
            managementBusy={managementBusy}
            onRequestLoan={onRequestLoan}
            onEditBook={onEditBook}
            onDeleteBook={onDeleteBook}
            onViewMember={onViewMember}
          />;
        })}</div>}
    </>}
    {section === "requests" && <>
      <div className="section-bar"><span>SOLICITAÇÕES DE EMPRÉSTIMO</span><span>{isAdmin ? "TODAS AS PESSOAS" : "SUAS SOLICITAÇÕES"}</span></div>
      {loansLoading ? <div className="loan-loading" role="status">Carregando solicitações...</div> : loanOverview.requests.length === 0
        ? <EmptyState title="Nenhuma solicitação" text="Quando você solicitar um livro físico, o andamento aparecerá aqui." />
        : <div className="loan-card-list">{loanOverview.requests.map((request) => <article className="loan-record-card" key={request.id}>
          <div className="loan-record-heading"><div className="loan-record-book"><CoverImage imageUrl={request.book_image_url} defaultCoverUrl={defaultCoverUrl} alt={`Capa de ${request.book_title}`} className="loan-record-cover" /><div><span className="loan-card-kicker">LIVRO SOLICITADO</span><h2>{request.book_title}</h2></div></div><LoanStatus status={request.status} /></div>
          <div className="loan-record-details"><span><small>Solicitante</small><strong>{request.requester_name}</strong></span><span><small>Solicitado em</small><strong>{formatDate(request.requested_at)}</strong></span>{request.decided_by_name && <span><small>Decidido por</small><strong>{request.decided_by_name}</strong></span>}</div>
          {request.status === "pending" && isAdmin && <div className="loan-actions"><button className="outline-button" disabled={loanBusy} onClick={() => decideRequest(request, "reject")}>Recusar</button><button className="primary-button" disabled={loanBusy} onClick={() => decideRequest(request, "approve")}>Aprovar empréstimo</button></div>}
        </article>)}</div>}
    </>}
    {section === "loans" && <>
      <div className="section-bar"><span>EMPRÉSTIMOS ATIVOS E HISTÓRICO</span><span>{isAdmin ? "ACERVO COMPLETO" : "SEUS LIVROS"}</span></div>
      {loansLoading ? <div className="loan-loading" role="status">Carregando empréstimos...</div> : loanOverview.loans.length === 0
        ? <EmptyState title="Nenhum empréstimo" text="Os empréstimos ativos e concluídos aparecerão aqui." />
        : <div className="loan-card-list">{loanOverview.loans.map((loan) => <LoanRecordCard
          key={loan.id}
          loan={loan}
          defaultCoverUrl={defaultCoverUrl}
          isAdmin={isAdmin}
          currentUserId={currentUserId}
          loanBusy={loanBusy}
          onRequestReturn={() => void onRequestReturn(loan)}
          onConfirmReturn={() => confirmReturn(loan)}
        />)}</div>}
    </>}
  </>;
}

function CoverImage({ imageUrl, defaultCoverUrl, alt, className, loading = "lazy", emptyLabel }: {
  imageUrl: string | null | undefined;
  defaultCoverUrl: string;
  alt: string;
  className?: string;
  loading?: "eager" | "lazy";
  emptyLabel?: ReactNode;
}) {
  const customSource = imageUrl?.trim() || "";
  const defaultSource = defaultCoverUrl.trim();
  const preferredSource = customSource || defaultSource;
  const fallbackSource = customSource && defaultSource && customSource !== defaultSource ? defaultSource : "";
  const sourceKey = `${preferredSource}\u0000${fallbackSource}`;
  const [failureState, setFailureState] = useState<{ key: string; sources: Set<string> }>({ key: "", sources: new Set() });
  const [loadedSource, setLoadedSource] = useState("");
  const [nearViewport, setNearViewport] = useState(loading === "eager");
  const frameRef = useRef<HTMLSpanElement>(null);
  const activeKeyRef = useRef(sourceKey);
  activeKeyRef.current = sourceKey;
  const failedSources = failureState.key === sourceKey ? failureState.sources : new Set<string>();
  const source = [preferredSource, fallbackSource].find((candidate) => candidate && !failedSources.has(candidate)) || "";
  const loaded = Boolean(source && loadedSource === source);

  function failSource(failedSource: string) {
    if (activeKeyRef.current !== sourceKey) return;
    setFailureState((current) => {
      const sources = current.key === sourceKey ? new Set(current.sources) : new Set<string>();
      sources.add(failedSource);
      return { key: sourceKey, sources };
    });
  }

  useEffect(() => {
    if (!source || loading === "eager" || typeof IntersectionObserver === "undefined") {
      setNearViewport(true);
      return;
    }
    setNearViewport(false);
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setNearViewport(true);
        observer.disconnect();
      }
    }, { rootMargin: "200px" });
    if (frameRef.current) observer.observe(frameRef.current);
    return () => observer.disconnect();
  }, [loading, source, sourceKey]);

  useEffect(() => {
    if (!source || loaded || !nearViewport) return;
    const timeout = window.setTimeout(() => failSource(source), 15000);
    return () => window.clearTimeout(timeout);
  }, [loaded, nearViewport, source, sourceKey]);

  return <span
    ref={frameRef}
    className={`cover-image-frame ${className || ""}`}
    role="img"
    aria-label={alt}
  >
    {!loaded && <span className="cover-image-placeholder" aria-hidden="true">
      {emptyLabel || <BookOpen size={27} strokeWidth={1.4} />}
    </span>}
    {source && <img
      className="cover-image-source"
      src={source}
      alt=""
      aria-hidden="true"
      loading={loading}
      style={{ visibility: loaded ? "visible" : "hidden" }}
      onLoad={() => {
        if (activeKeyRef.current === sourceKey) setLoadedSource(source);
      }}
      onError={() => failSource(source)}
    />}
  </span>;
}

function BookCard({ book, index, defaultCoverUrl, availability, gradeAllowed, ownRequestPending, ownLoanActive, loanBusy, loanDisabled, loanError, isAdmin, managementBusy, onRequestLoan, onEditBook, onDeleteBook, onViewMember }: {
  book: Book;
  index: number;
  defaultCoverUrl: string;
  availability: "available" | "pending" | "borrowed";
  gradeAllowed: boolean;
  ownRequestPending: boolean;
  ownLoanActive: boolean;
  loanBusy: boolean;
  loanDisabled: boolean;
  loanError: string | null;
  isAdmin: boolean;
  managementBusy: boolean;
  onRequestLoan: (book: Book) => Promise<void>;
  onEditBook: (book: Book) => void;
  onDeleteBook: (book: Book) => Promise<boolean>;
  onViewMember: (id: string, name: string) => void;
}) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [requestPending, setRequestPending] = useState(false);
  const palettes = ["cover-green", "cover-rose", "cover-blue", "cover-ochre"];
  const availabilityLabel = availability === "borrowed" ? "Emprestado" : availability === "pending" ? "Aguardando aprovação" : "Disponível";
  async function requestLoan() {
    setRequestPending(true);
    try { await onRequestLoan(book); }
    finally { setRequestPending(false); }
  }
  async function deleteBook() {
    if (await onDeleteBook(book)) setDetailsOpen(false);
  }

  return <>
    <article className="book-card" style={{ animationDelay: `${index * 45}ms` }}>
      <button
        type="button"
        className="book-card-trigger"
        aria-label={`Abrir detalhes de ${book.title}`}
        aria-haspopup="dialog"
        onClick={() => setDetailsOpen(true)}
      >
        <div className={`book-cover ${palettes[index % palettes.length]}`}>
          <CoverImage imageUrl={book.image_url} defaultCoverUrl={defaultCoverUrl} alt={`Capa de ${book.title}`} className="book-cover-image" />
          <span className={`cover-format ${book.format === "online" ? "cover-format-online" : ""}`}>{book.format === "online" ? "ONLINE" : "FÍSICO"}</span>
          {book.format === "physical" && <span className={`availability-badge availability-${availability}`}>{availabilityLabel}</span>}
        </div>
        <div className="book-info">
          <div className="book-meta"><span>{book.publisher || "Editora não informada"}</span><span>GRAU {book.minimum_degree}</span></div>
          <h3>{book.title}</h3><p className="book-author">{book.author}</p>
          {book.description && <p className="book-description">{book.description}</p>}
          <div className="book-bottom">
            <span>{book.published_at ? `Publicado em ${book.published_at}` : "Data não informada"}</span>
            <span className="book-card-hint">Ver detalhes <span aria-hidden="true">↗</span></span>
          </div>
        </div>
      </button>
    </article>
    {detailsOpen && <Modal
      title={book.title}
      badge={book.format === "online" ? "Online" : "Físico"}
      className="book-detail-modal"
      closeBlocked={requestPending || (isAdmin && managementBusy)}
      onClose={() => setDetailsOpen(false)}
    >
      <div className="book-detail-content">
        <div className="book-detail-cover"><CoverImage imageUrl={book.image_url} defaultCoverUrl={defaultCoverUrl} alt={`Capa de ${book.title}`} className="book-detail-cover-image" loading="eager" /></div>
        <div className="book-detail-copy">
          <span className={`book-detail-availability ${book.format === "physical" ? `availability-${availability}` : ""}`}>
            {book.format === "online" ? "Acesso online" : availabilityLabel}
          </span>
          <p className="book-detail-author">{book.author}</p>
          <dl>
            <div><dt>Editora</dt><dd>{book.publisher || "Não informada"}</dd></div>
            <div><dt>Publicação</dt><dd>{book.published_at || "Não informada"}</dd></div>
            <div><dt>Grau mínimo</dt><dd>{book.minimum_degree}</dd></div>
            {book.format === "physical" && <div><dt>Disponibilidade</dt><dd>{availabilityLabel}</dd></div>}
          </dl>
          {book.description && <p className="book-detail-description">{book.description}</p>}
        </div>
      </div>
      <div className="book-detail-actions">
        {book.format === "online"
          ? book.access_url && <a className="primary-button book-detail-primary" href={book.access_url} target="_blank" rel="noreferrer">Acessar livro online ↗</a>
          : isAdmin
            ? <p className="loan-inline-message">Administradores não podem solicitar nem reservar livros.</p>
            : ownLoanActive
            ? <p className="loan-inline-message">Você está com este livro emprestado.</p>
            : ownRequestPending
              ? <p className="loan-inline-message">Você já possui uma solicitação pendente para este livro.</p>
              : loanError
                ? <p className="loan-inline-message">Não foi possível verificar a disponibilidade. Atualize a lista antes de solicitar.</p>
                : !gradeAllowed
                  ? <p className="loan-inline-message">Seu grau não permite solicitar este livro.</p>
                  : availability !== "available"
                    ? <p className="loan-inline-message">{availabilityLabel}. Não é possível solicitar enquanto isso.</p>
                    : <button className="primary-button book-detail-primary" disabled={loanDisabled || requestPending} onClick={() => void requestLoan()}>{requestPending ? "Enviando..." : "Solicitar empréstimo"}</button>}
        {isAdmin && <div className="book-detail-admin-actions">
          <button type="button" className="outline-button" disabled={managementBusy} onClick={() => { setDetailsOpen(false); onEditBook(book); }}>Editar livro</button>
          <button type="button" className="outline-button book-delete-button" disabled={managementBusy} onClick={() => void deleteBook()}>Excluir livro</button>
        </div>}
      </div>
      <LoanHistorySection
        kind="book"
        entityId={book.id}
        defaultCoverUrl={defaultCoverUrl}
        isAdmin={isAdmin}
        onViewMember={(id, name) => { setDetailsOpen(false); onViewMember(id, name); }}
      />
    </Modal>}
  </>;
}

function LoanStatus({ status }: { status: LoanRequest["status"] | "active" | "late" | "returned" | "return-requested" }) {
  const labels = {
    pending: "Pendente",
    approved: "Aprovada",
    rejected: "Recusada",
    active: "Emprestado",
    late: "Atrasado",
    returned: "Devolvido",
    "return-requested": "Devolução solicitada",
  };
  return <span className={`loan-status loan-status-${status}`}>{labels[status]}</span>;
}

function LoanRecordCard({ loan, defaultCoverUrl, isAdmin, currentUserId, loanBusy, onRequestReturn, onConfirmReturn }: {
  loan: LoanRecord;
  defaultCoverUrl: string;
  isAdmin: boolean;
  currentUserId: string;
  loanBusy: boolean;
  onRequestReturn: () => void;
  onConfirmReturn: () => void;
}) {
  const active = !loan.returned_at;
  const status = !active ? "returned" : loan.return_requested_at ? "return-requested" : loan.days_late > 0 ? "late" : "active";
  return <article className={`loan-record-card ${status === "late" ? "loan-record-late" : ""}`}>
    <div className="loan-record-heading"><div className="loan-record-book"><CoverImage imageUrl={loan.book_image_url} defaultCoverUrl={defaultCoverUrl} alt={`Capa de ${loan.book_title}`} className="loan-record-cover" /><div><span className="loan-card-kicker">{active ? "EMPRÉSTIMO ATIVO" : "HISTÓRICO"}</span><h2>{loan.book_title}</h2></div></div><LoanStatus status={status} /></div>
    <div className="loan-record-details"><span><small>Leitor</small><strong>{loan.borrower_name}</strong></span><span><small>Retirado em</small><strong>{formatDate(loan.checked_out_at)}</strong></span><span><small>{active ? "Devolver até" : "Devolvido em"}</small><strong>{formatDate(active ? loan.due_at : loan.returned_at ?? "")}</strong></span><span><small>{loan.days_late > 0 ? `Atraso: ${loan.days_late} ${loan.days_late === 1 ? "dia" : "dias"}` : "Multa por atraso"}</small><strong>{formatCurrency(loan.fine_cents)}</strong></span></div>
    <p className="loan-record-note">{active ? `Empréstimo aprovado por ${loan.approved_by_name}.` : `Devolução confirmada por ${loan.returned_by_name ?? "administrador"}${loan.days_late ? ` · ${loan.days_late} dias de atraso` : ""}.`}</p>
    {active && <div className="loan-actions">
      {isAdmin
        ? <button className="primary-button" disabled={loanBusy} onClick={onConfirmReturn}>Registrar devolução</button>
        : loan.user_id === currentUserId && !loan.return_requested_at
          ? <button className="outline-button" disabled={loanBusy} onClick={onRequestReturn}>Solicitar devolução</button>
          : loan.user_id === currentUserId && loan.return_requested_at
            ? <span className="loan-inline-message">Aguardando confirmação da biblioteca.</span>
            : null}
    </div>}
  </article>;
}

function formatCurrency(cents: number) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
}

function BooksPage({ books, loanOverview, defaultCoverUrl, onSave, onDelete, busy, onViewMember }: {
  books: Book[];
  loanOverview: LoanOverview;
  defaultCoverUrl: string;
  onSave: (input: BookInput, book?: Book) => Promise<void>;
  onDelete: (book: Book) => Promise<boolean>;
  busy: boolean;
  onViewMember: (id: string, name: string) => void;
}) {
  const [editing, setEditing] = useState<Book | null | "new">(null);
  const [detailsBook, setDetailsBook] = useState<Book | null>(null);
  const [search, setSearch] = useState("");
  const visible = books.filter((book) => `${book.title} ${book.author}`.toLowerCase().includes(search.toLowerCase()));
  return <>
    <section className="page-heading admin-heading"><div><span className="eyebrow"><span /> CURADORIA DO ACERVO</span><h1>Gerenciar livros.</h1><p>Cadastre, atualize e mantenha a estante em movimento.</p></div><button className="primary-button" onClick={() => setEditing("new")}><Plus size={17} /> Adicionar livro</button></section>
    <div className="stat-strip"><div><span>TÍTULOS CADASTRADOS</span><strong>{books.length}</strong></div><div><span>LIVROS FÍSICOS</span><strong>{books.filter((book) => book.format === "physical").length}</strong></div><div><span>LIVROS ONLINE</span><strong>{books.filter((book) => book.format === "online").length}</strong></div></div>
    <div className="table-toolbar"><label className="search-box search-compact"><Search size={17} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar título ou autor" /></label><span>{visible.length} itens</span></div>
    <div className="data-table-wrap"><table className="data-table"><thead><tr><th>LIVRO</th><th>EDITORA</th><th>FORMATO</th><th>GRAU MÍNIMO</th><th><span className="sr-only">Ações</span></th></tr></thead><tbody>
      {visible.map((book) => <tr key={book.id}><td data-label="Livro"><div className="table-book"><span className="mini-cover"><CoverImage imageUrl={book.image_url} defaultCoverUrl={defaultCoverUrl} alt={`Capa de ${book.title}`} className="mini-cover-image" /></span><span><strong>{book.title}</strong><small>{book.author}</small></span></div></td><td data-label="Editora" className="muted-cell">{book.publisher || "—"}</td><td data-label="Formato"><span className={`stock-pill ${book.format === "online" ? "pill-blue" : "pill-gray"}`}>{book.format === "online" ? "Online" : "Físico"}</span></td><td data-label="Grau mínimo">{isValidDegree(book.minimum_degree) ? book.minimum_degree : "Inválido"}</td><td data-label="Ações"><div className="row-actions"><button title="Ver detalhes do livro" aria-label={`Ver detalhes de ${book.title}`} disabled={busy} onClick={() => setDetailsBook(book)}><Eye size={15} /></button><button title="Editar livro" aria-label={`Editar ${book.title}`} disabled={busy} onClick={() => setEditing(book)}><UserRound size={15} /></button><button title="Excluir livro" aria-label={`Excluir ${book.title}`} disabled={busy} onClick={() => void onDelete(book)}><Trash2 size={15} /></button></div></td></tr>)}
    </tbody></table>{visible.length === 0 && <EmptyState title="Nenhum livro encontrado" text="Ajuste sua busca ou adicione um novo título." />}</div>
    {editing && <BookDialog book={editing === "new" ? null : editing} busy={busy} onClose={() => setEditing(null)} onSave={async (input) => { await onSave(input, editing === "new" ? undefined : editing); setEditing(null); }} />}
    {detailsBook && <BookAdminDetailsDialog
      book={detailsBook}
      loanOverview={loanOverview}
      defaultCoverUrl={defaultCoverUrl}
      busy={busy}
      onClose={() => setDetailsBook(null)}
      onEdit={() => { setDetailsBook(null); setEditing(detailsBook); }}
      onDelete={async () => { if (await onDelete(detailsBook)) setDetailsBook(null); }}
      onViewMember={(id, name) => { setDetailsBook(null); onViewMember(id, name); }}
    />}
  </>;
}

function BookAdminDetailsDialog({ book, loanOverview, defaultCoverUrl, busy, onClose, onEdit, onDelete, onViewMember }: {
  book: Book;
  loanOverview: LoanOverview;
  defaultCoverUrl: string;
  busy: boolean;
  onClose: () => void;
  onEdit: () => void;
  onDelete: () => Promise<void>;
  onViewMember: (id: string, name: string) => void;
}) {
  const activeLoan = loanOverview.loans.find((loan) => loan.book_id === book.id && !loan.returned_at);
  const pendingRequest = loanOverview.requests.find((request) => request.book_id === book.id && request.status === "pending");
  const availability = loanOverview.availability.find((item) => item.book_id === book.id)?.state;
  const availabilityLabel = book.format === "online"
    ? "Disponível para acesso online"
    : availability === "borrowed"
      ? "Emprestado"
      : availability === "pending"
        ? "Aguardando aprovação"
        : availability === "available"
          ? "Disponível"
          : "Disponibilidade não carregada";

  return <Modal title={book.title} badge={book.format === "online" ? "Online" : "Físico"} className="book-detail-modal" onClose={onClose} closeBlocked={busy}>
    <div className="book-detail-content">
      <div className="book-detail-cover"><CoverImage imageUrl={book.image_url} defaultCoverUrl={defaultCoverUrl} alt={`Capa de ${book.title}`} className="book-detail-cover-image" loading="eager" /></div>
      <div className="book-detail-copy">
        <span className={`book-detail-availability ${book.format === "physical" ? `availability-${availability}` : ""}`}>{availabilityLabel}</span>
        <p className="book-detail-author">{book.author}</p>
        <dl>
          <div><dt>Editora</dt><dd>{book.publisher || "Não informada"}</dd></div>
          <div><dt>Publicação</dt><dd>{book.published_at || "Não informada"}</dd></div>
          <div><dt>Grau mínimo</dt><dd>{isValidDegree(book.minimum_degree) ? book.minimum_degree : "Inválido — corrija ao editar"}</dd></div>
          {book.isbn && <div><dt>ISBN</dt><dd>{book.isbn}</dd></div>}
          {book.access_url && <div><dt>Link de acesso</dt><dd><a href={book.access_url} target="_blank" rel="noreferrer">Abrir livro ↗</a></dd></div>}
        </dl>
        {book.description && <p className="book-detail-description">{book.description}</p>}
      </div>
    </div>
    {book.format === "physical" && <section className="book-admin-loan-info" aria-label="Informações de empréstimo">
      <h3>Disponibilidade e empréstimos</h3>
      {activeLoan
        ? <p><strong>Emprestado para:</strong> {activeLoan.borrower_name} · <strong>Devolver até:</strong> {formatDate(activeLoan.due_at)}{activeLoan.return_requested_at ? " · Devolução solicitada" : ""}</p>
        : pendingRequest
          ? <p><strong>Solicitação pendente:</strong> {pendingRequest.requester_name} · {formatDate(pendingRequest.requested_at)}</p>
          : <p>{availabilityLabel}. Não há empréstimo ativo ou solicitação pendente.</p>}
    </section>}
    <LoanHistorySection
      kind="book"
      entityId={book.id}
      defaultCoverUrl={defaultCoverUrl}
      isAdmin
      onViewMember={onViewMember}
    />
    <div className="modal-actions book-admin-actions">
      <button type="button" className="outline-button" onClick={onClose}>Fechar</button>
      <button type="button" className="outline-button" disabled={busy} onClick={onEdit}>Editar livro</button>
      <button type="button" className="primary-button book-delete-button" disabled={busy} onClick={() => void onDelete()}>Excluir livro</button>
    </div>
  </Modal>;
}

function MemberHistoryDialog({ member, defaultCoverUrl, onClose }: {
  member: { id: string; name: string };
  defaultCoverUrl: string;
  onClose: () => void;
}) {
  return <Modal title={member.name} badge="Perfil" onClose={onClose}>
    <LoanHistorySection kind="user" entityId={member.id} defaultCoverUrl={defaultCoverUrl} isAdmin />
  </Modal>;
}

function LoanHistorySection({ kind, entityId, defaultCoverUrl, isAdmin = false, onViewMember }: {
  kind: "book" | "user";
  entityId: string;
  defaultCoverUrl: string;
  isAdmin?: boolean;
  onViewMember?: (id: string, name: string) => void;
}) {
  const [records, setRecords] = useState<LoanRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    const path = kind === "book"
      ? `/api/loans/history/books/${encodeURIComponent(entityId)}`
      : `/api/loans/history/users/${encodeURIComponent(entityId)}`;
    setLoading(true);
    setError("");
    void api<{ loans: LoanRecord[] }>(path)
      .then((response) => { if (active) setRecords(response.loans); })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : "Não foi possível carregar o histórico.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [entityId, kind]);

  return <section className="loan-history-section" aria-label={kind === "book" ? "Histórico de empréstimos" : "Histórico de livros"}>
    <div className="loan-history-heading"><h3>{kind === "book" ? "Histórico de empréstimos" : "Histórico de livros"}</h3>{!loading && !error && <span>{records.length} {records.length === 1 ? "registro" : "registros"}</span>}</div>
    {loading
      ? <p className="loan-history-message" role="status">Carregando histórico...</p>
      : error
        ? <p className="loan-history-message loan-history-error" role="alert">{error}</p>
        : records.length === 0
          ? <p className="loan-history-message">Ainda não há empréstimos registrados.</p>
          : <div className="loan-history-list">{records.map((record) => <LoanHistoryCard
            key={record.id}
            record={record}
            kind={kind}
            defaultCoverUrl={defaultCoverUrl}
            isAdmin={isAdmin}
            onViewMember={onViewMember}
          />)}</div>}
  </section>;
}

function LoanHistoryCard({ record, kind, defaultCoverUrl, isAdmin, onViewMember }: {
  record: LoanRecord;
  kind: "book" | "user";
  defaultCoverUrl: string;
  isAdmin: boolean;
  onViewMember?: (id: string, name: string) => void;
}) {
  const status = record.returned_at
    ? "returned"
    : record.days_late > 0
      ? "late"
      : record.return_requested_at
        ? "return-requested"
        : "active";
  return <article className="loan-history-card">
    {kind === "user" && <span className="loan-history-cover">
      <CoverImage imageUrl={record.book_image_url} defaultCoverUrl={defaultCoverUrl} alt={`Capa de ${record.book_title}`} className="loan-history-cover-image" />
    </span>}
    <div className="loan-history-card-content">
      <header className="loan-history-card-heading">
        <div>
          <span className="loan-card-kicker">{kind === "book" ? "LEITOR" : "LIVRO"}</span>
          {kind === "book" && isAdmin && onViewMember
            ? <button type="button" className="member-history-trigger" onClick={() => onViewMember(record.user_id, record.borrower_name)}>{record.borrower_name}</button>
            : <h4>{kind === "book" ? record.borrower_name : record.book_title}</h4>}
          {kind === "user" && <p>{record.book_title}</p>}
        </div>
        <LoanStatus status={status} />
      </header>
      <dl className="loan-history-fields">
        <div><dt>Retirado em</dt><dd>{formatDate(record.checked_out_at)}</dd></div>
        <div><dt>Devolver até</dt><dd>{formatDate(record.due_at)}</dd></div>
        {record.returned_at && <div><dt>Devolvido em</dt><dd>{formatDate(record.returned_at)}</dd></div>}
        {record.days_late > 0 && <div><dt>Dias de atraso</dt><dd>{record.days_late}</dd></div>}
        <div><dt>Multa</dt><dd>{formatCurrency(record.fine_cents)}</dd></div>
        {kind === "user" && <div><dt>Aprovado por</dt><dd>{record.approved_by_name}</dd></div>}
        {kind === "user" && record.returned_at && <div><dt>Devolução confirmada por</dt><dd>{record.returned_by_name || "Administrador"}</dd></div>}
      </dl>
    </div>
  </article>;
}

function MembersPage({ members, currentUser, onAdd, onRole, onDegree, onPhone, onDelete, onResetPassword, onViewMember }: {
  members: Member[];
  currentUser: AuthUser;
  onAdd: (input: { name: string; email: string; cin: string; phone: string; password: string }) => Promise<void>;
  onRole: (member: Member) => Promise<string | null>;
  onDegree: (member: Member, degree: number) => Promise<void>;
  onPhone: (member: Member, phone: string) => Promise<void>;
  onDelete: (member: Member) => Promise<void>;
  onResetPassword: (member: Member, password: string) => Promise<void>;
  onViewMember: (id: string, name: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [dialog, setDialog] = useState<"new" | { member: Member; mode: "password" } | null>(null);
  const [roleDialog, setRoleDialog] = useState<Member | null>(null);
  const [rolePending, setRolePending] = useState(false);
  const [roleError, setRoleError] = useState("");
  const [phoneDialog, setPhoneDialog] = useState<Member | null>(null);
  const [degreeDialog, setDegreeDialog] = useState<Member | null>(null);
  const filtered = members.filter((member) => `${member.name} ${member.email} ${member.username ?? ""}`.toLowerCase().includes(search.toLowerCase()));
  return <>
    <section className="page-heading admin-heading"><div><span className="eyebrow"><span /> COMUNIDADE</span><h1>Quem faz parte.</h1><p>Contas, permissões e acessos da biblioteca.</p></div><button className="primary-button" onClick={() => setDialog("new")}><Plus size={17} /> Adicionar pessoa</button></section>
    <div className="stat-strip member-stats"><div><span>PESSOAS CADASTRADAS</span><strong>{members.length}</strong></div><div><span>ADMINISTRADORAS</span><strong>{members.filter((member) => member.role === "admin").length}</strong></div><div><span>MINHA CONTA</span><strong className="current-account">{currentUser.name}</strong></div></div>
    <div className="table-toolbar"><label className="search-box search-compact"><Search size={17} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar nome, e-mail ou CIM" /></label><span>{filtered.length} pessoas</span></div>
    <div className="data-table-wrap"><table className="data-table members-table"><thead><tr><th>PESSOA</th><th>CIM</th><th>TELEFONE</th><th>GRAU</th><th>PERMISSÃO</th><th><span className="sr-only">Ações</span></th></tr></thead><tbody>
      {filtered.map((member) => <tr key={member.id}><td data-label="Pessoa"><div className="table-book"><span className="avatar table-avatar">{initials(member.name)}</span><span><button type="button" className="member-history-trigger" onClick={() => onViewMember(member.id, member.name)}>{member.name}{member.id === currentUser.id && <em>você</em>}</button><small>{member.email}</small></span></div></td><td data-label="CIM" className="muted-cell cin-cell">{member.username ?? "—"}</td><td data-label="Telefone" className="muted-cell">{member.phone || "—"}</td><td data-label="Grau"><div className="member-degree-value"><strong>{isValidDegree(member.degree) ? member.degree : "Inválido"}</strong><button className="degree-edit-button" onClick={() => setDegreeDialog(member)} aria-label={`Editar grau de ${member.name}`}>Editar</button></div></td><td data-label="Permissão"><button className={`role-pill ${member.role === "admin" ? "role-admin" : "role-user"}`} onClick={() => { setRoleError(""); setRoleDialog(member); }} title="Alterar permissão"><span />{member.role === "admin" ? "Admin" : "Usuário"}<ChevronDown size={13} /></button></td><td data-label="Ações"><div className="row-actions"><button title="Editar telefone" onClick={() => setPhoneDialog(member)}><Mail size={15} /></button><button title="Redefinir senha" onClick={() => setDialog({ member, mode: "password" })}><LockKeyhole size={15} /></button><button title="Excluir conta" onClick={() => void onDelete(member)}><Trash2 size={15} /></button></div></td></tr>)}
    </tbody></table>{filtered.length === 0 && <EmptyState title="Nenhuma pessoa encontrada" text="Tente buscar por outro nome ou CIM." />}</div>
    {dialog === "new" && <MemberDialog onClose={() => setDialog(null)} onSave={async (input) => { await onAdd(input); setDialog(null); }} />}
    {dialog && dialog !== "new" && <PasswordDialog member={dialog.member} onClose={() => setDialog(null)} onSave={async (password) => { await onResetPassword(dialog.member, password); setDialog(null); }} />}
    {roleDialog && <Modal title={roleDialog.role === "admin" ? "Remover privilégio administrativo?" : "Tornar administrador?"} onClose={() => setRoleDialog(null)}>
      <p className="modal-description">{roleDialog.role === "admin"
        ? <><strong>{roleDialog.name}</strong> deixará de ter acesso administrativo ao catálogo e às pessoas.</>
        : <><strong>{roleDialog.name}</strong> receberá privilégios administrativos para gerenciar livros, pessoas e configurações da biblioteca.</>}</p>
      {roleError && <p className="form-error" role="alert">{roleError}</p>}
      <div className="modal-actions"><button type="button" className="outline-button" disabled={rolePending} onClick={() => setRoleDialog(null)}>Cancelar</button><button className="primary-button" disabled={rolePending} onClick={async () => {
        setRolePending(true);
        setRoleError("");
        try {
          const error = await onRole(roleDialog);
          if (error) setRoleError(error);
          else setRoleDialog(null);
        }
        finally { setRolePending(false); }
      }}>{rolePending ? "Confirmando..." : "Confirmar"}</button></div>
    </Modal>}
    {phoneDialog && <PhoneDialog member={phoneDialog} onClose={() => setPhoneDialog(null)} onSave={async (phone) => { await onPhone(phoneDialog, phone); setPhoneDialog(null); }} />}
    {degreeDialog && <DegreeDialog member={degreeDialog} onClose={() => setDegreeDialog(null)} onSave={async (degree) => { await onDegree(degreeDialog, degree); setDegreeDialog(null); }} />}
  </>;
}

function DegreeDialog({ member, onClose, onSave }: {
  member: Member;
  onClose: () => void;
  onSave: (degree: number) => Promise<void>;
}) {
  const currentDegree = member.degree;
  const currentDegreeIsValid = isValidDegree(currentDegree);
  const [degreeText, setDegreeText] = useState(String(currentDegreeIsValid ? currentDegree : 0));
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const selectedDegree = /^\d+$/.test(degreeText) && isValidDegree(Number(degreeText)) ? Number(degreeText) : 0;

  function changeDegree(value: string) {
    if (value === "") {
      setDegreeText("");
      setError("Informe um número inteiro entre 0 e 33.");
      return;
    }
    if (!/^\d+$/.test(value) || !isValidDegree(Number(value))) {
      setError("O grau precisa ser um número inteiro entre 0 e 33.");
      return;
    }
    setDegreeText(String(Number(value)));
    setError("");
  }

  function blockInvalidDegreeKeys(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (["e", "E", "+", "-", ".", ","].includes(event.key)) event.preventDefault();
  }

  function pasteDegree(event: ReactClipboardEvent<HTMLInputElement>) {
    event.preventDefault();
    changeDegree(event.clipboardData.getData("text").trim());
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!/^\d+$/.test(degreeText) || !isValidDegree(Number(degreeText))) {
      setError("O grau precisa ser um número inteiro entre 0 e 33.");
      return;
    }
    setPending(true);
    try {
      await onSave(Number(degreeText));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Não foi possível salvar o grau.");
    } finally {
      setPending(false);
    }
  }

  return <Modal title="Definir grau de acesso" className="degree-modal" onClose={onClose}>
    <p className="modal-description">O grau controla quais livros <strong>{member.name}</strong> pode consultar.</p>
    <div className="degree-current">
      <span>{currentDegreeIsValid ? "Grau atual" : "Grau atual inválido no cadastro"}</span>
      <strong>{String(currentDegree ?? "Não informado")}</strong>
    </div>
    <form className="degree-dialog-form" onSubmit={(event) => void submit(event)}>
      <label className="degree-slider-label" htmlFor="member-degree-slider">Grau selecionado <strong>{degreeText === "" ? "—" : selectedDegree}</strong></label>
      <input id="member-degree-slider" className="degree-slider" type="range" min="0" max="33" step="1" value={selectedDegree}
        onChange={(event) => changeDegree(event.target.value)} aria-valuetext={`Grau ${selectedDegree}`} />
      <div className="degree-slider-ticks" aria-hidden="true"><span>0</span><span>11</span><span>22</span><span>33</span></div>
      <FormField label="Ou informe o grau"><input type="number" min="0" max="33" step="1" inputMode="numeric" value={degreeText}
        onChange={(event) => changeDegree(event.target.value)} onKeyDown={blockInvalidDegreeKeys} onPaste={pasteDegree}
        aria-describedby={error ? "member-degree-error" : undefined} aria-invalid={Boolean(error)} required /></FormField>
      {error && <p id="member-degree-error" className="form-error" role="alert">{error}</p>}
      <div className="modal-actions"><button type="button" className="outline-button" disabled={pending} onClick={onClose}>Cancelar</button><button className="primary-button" disabled={pending || Boolean(error)}>{pending ? "Salvando..." : "Salvar grau"}</button></div>
    </form>
  </Modal>;
}

function LogsPage({ logs, systemLogs, onRefresh }: { logs: ActivityLog[]; systemLogs: SystemLog[]; onRefresh: () => void }) {
  const [period, setPeriod] = useState<"all" | "day" | "week" | "month">("week");
  const [severity, setSeverity] = useState<"all" | SystemLog["level"]>("all");
  const [feature, setFeature] = useState("all");
  const features = [...new Set(systemLogs.map((log) => log.origin || log.category || log.area))];
  const now = Date.now();
  const cutoff = period === "day" ? now - 24 * 60 * 60 * 1000
    : period === "week" ? now - 7 * 24 * 60 * 60 * 1000
      : period === "month" ? now - 30 * 24 * 60 * 60 * 1000 : 0;
  const visibleLogs = systemLogs.filter((log) => {
    const time = new Date(log.occurred_at).getTime();
    const area = log.origin || log.category || log.area;
    return (cutoff === 0 || time >= cutoff) &&
      (severity === "all" || log.level === severity) &&
      (feature === "all" || area === feature);
  });

  return <>
    <section className="page-heading admin-heading">
      <div><span className="eyebrow"><span /> AUDITORIA</span><h1>Registros de atividade.</h1><p>Acompanhe alterações feitas no acervo e suas responsáveis.</p></div>
      <button className="outline-button" onClick={onRefresh}>Atualizar registros</button>
    </section>
    <section className="system-logs-section">
      <div className="section-bar"><span>OCORRÊNCIAS DO SISTEMA</span><span>{visibleLogs.length} ocorrências</span></div>
      <div className="log-filters">
        <label>Período<select value={period} onChange={(event) => setPeriod(event.target.value as typeof period)}><option value="day">Últimas 24 horas</option><option value="week">Últimos 7 dias</option><option value="month">Últimos 30 dias</option><option value="all">Todo o período disponível</option></select></label>
        <label>Gravidade<select value={severity} onChange={(event) => setSeverity(event.target.value as typeof severity)}><option value="all">Todas</option><option value="info">Informação</option><option value="warning">Atenção</option><option value="error">Erro</option></select></label>
        <label>Funcionalidade<select value={feature} onChange={(event) => setFeature(event.target.value)}><option value="all">Todas</option>{features.map((item) => <option key={item} value={item}>{friendlyFeature(item)}</option>)}</select></label>
      </div>
      {visibleLogs.length === 0
        ? <EmptyState title="Nenhuma ocorrência encontrada" text="Ajuste os filtros ou verifique novamente mais tarde." />
        : <div className="system-log-list">{visibleLogs.map((log) => {
          const title = friendlyLogMessage(log);
          const place = friendlyFeature(log.origin || log.category || log.area);
          const impact = log.status_code && log.status_code >= 500
            ? "A solicitação não foi concluída. Tente novamente mais tarde."
            : log.status_code && log.status_code >= 400
              ? "A operação foi interrompida e nenhuma alteração foi aplicada."
              : "A ocorrência foi registrada para acompanhamento.";
          return <article className={`system-log-card log-card-${log.level}`} key={log.id}>
            <header><span className={`log-level log-${log.level}`}>{friendlySeverity(log.level)}</span><time>{formatDate(log.occurred_at)}</time></header>
            <h2>{title}</h2>
            <p><strong>Onde:</strong> {place}</p>
            <p><strong>Situação:</strong> {impact}</p>
            {(log.technical_detail || log.status_code) && <details>
              <summary>Detalhes técnicos</summary>
              {log.status_code && <p>Código de resposta: {log.status_code}</p>}
              {log.technical_detail && <pre>{log.technical_detail}</pre>}
            </details>}
          </article>;
        })}</div>}
    </section>
    <div className="data-table-wrap">
      <table className="data-table"><thead><tr><th>DATA</th><th>RESPONSÁVEL</th><th>AÇÃO</th><th>DESTINO</th><th>DETALHE</th></tr></thead>
        <tbody>{logs.map((log) => <tr key={log.id}><td data-label="Data" className="muted-cell">{formatDate(log.created_at)}</td><td data-label="Responsável"><strong>{log.actor_name}</strong></td><td data-label="Ação"><span className="stock-pill pill-green">{log.action}</span></td><td data-label="Destino">{log.target}</td><td data-label="Detalhe" className="muted-cell">{log.detail || "—"}</td></tr>)}</tbody>
      </table>
      {logs.length === 0 && <EmptyState title="Nenhum registro ainda" text="As próximas alterações administrativas aparecerão aqui." />}
    </div>
  </>;
}

function LibrarySettingsPage({ libraryName, defaultCoverUrl, loanDurationDays, dailyFineAmount, onSaveLibraryName, onSaveDefaultCoverUrl, onSaveLoanDuration, onSaveDailyFine, onUnsavedChange }: {
  libraryName: string;
  defaultCoverUrl: string;
  loanDurationDays: number;
  dailyFineAmount: number;
  onSaveLibraryName: (name: string) => Promise<void>;
  onSaveDefaultCoverUrl: (url: string) => Promise<void>;
  onSaveLoanDuration: (days: number) => Promise<void>;
  onSaveDailyFine: (amount: number) => Promise<void>;
  onUnsavedChange: (unsaved: boolean) => void;
}) {
  const [name, setName] = useState(libraryName);
  const [coverUrl, setCoverUrl] = useState(defaultCoverUrl);
  const [durationDraft, setDurationDraft] = useState(String(loanDurationDays));
  const [fineDraft, setFineDraft] = useState(dailyFineAmount.toFixed(2));
  const [editing, setEditing] = useState<"name" | "cover" | "duration" | "fine" | null>(null);
  const [saving, setSaving] = useState<"name" | "cover" | "duration" | "fine" | null>(null);
  const [errors, setErrors] = useState<{ name?: string; cover?: string; duration?: string; fine?: string }>({});
  const [saved, setSaved] = useState<"name" | "cover" | "duration" | "fine" | null>(null);

  function hasChanges(section: "name" | "cover" | "duration" | "fine") {
    if (section === "name") return name !== libraryName;
    if (section === "cover") return coverUrl !== defaultCoverUrl;
    if (section === "duration") return durationDraft === "" || Number(durationDraft) !== loanDurationDays;
    return fineDraft === "" || Number(fineDraft) !== dailyFineAmount;
  }

  function resetDraft(section: "name" | "cover" | "duration" | "fine") {
    if (section === "name") setName(libraryName);
    if (section === "cover") {
      setCoverUrl(defaultCoverUrl);
    }
    if (section === "duration") setDurationDraft(String(loanDurationDays));
    if (section === "fine") setFineDraft(dailyFineAmount.toFixed(2));
  }

  function startEdit(section: "name" | "cover" | "duration" | "fine") {
    if (editing && editing !== section) {
      if (hasChanges(editing) && !window.confirm("Descartar as alterações não salvas?")) return;
      resetDraft(editing);
      setErrors((current) => ({ ...current, [editing]: undefined }));
      onUnsavedChange(false);
    }
    resetDraft(section);
    setEditing(section);
    setSaved(null);
  }

  function cancelEdit(section: "name" | "cover" | "duration" | "fine") {
    if (hasChanges(section) && !window.confirm("Descartar as alterações não salvas?")) return;
    resetDraft(section);
    setErrors((current) => ({ ...current, [section]: undefined }));
    onUnsavedChange(false);
    setEditing(null);
  }

  async function submitName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving("name");
    setErrors((current) => ({ ...current, name: undefined }));
    setSaved(null);
    try {
      await onSaveLibraryName(name);
      onUnsavedChange(false);
      setEditing(null);
      setSaved("name");
    } catch (error) {
      setErrors((current) => ({ ...current, name: error instanceof Error ? error.message : "Não foi possível salvar o nome." }));
    } finally {
      setSaving(null);
    }
  }

  async function submitDuration(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const days = Number(durationDraft);
    if (!Number.isInteger(days) || days < 1 || days > 365) {
      setErrors((current) => ({ ...current, duration: "Informe um prazo entre 1 e 365 dias." }));
      return;
    }
    setSaving("duration");
    setErrors((current) => ({ ...current, duration: undefined }));
    setSaved(null);
    try {
      await onSaveLoanDuration(days);
      onUnsavedChange(false);
      setEditing(null);
      setSaved("duration");
    } catch (error) {
      setErrors((current) => ({ ...current, duration: error instanceof Error ? error.message : "Não foi possível salvar o prazo." }));
    } finally {
      setSaving(null);
    }
  }

  async function submitFine(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const amount = Number(fineDraft);
    if (!Number.isFinite(amount) || amount < 0 || !Number.isSafeInteger(Math.round(amount * 100))) {
      setErrors((current) => ({ ...current, fine: "Informe um valor válido com até duas casas decimais." }));
      return;
    }
    setSaving("fine");
    setErrors((current) => ({ ...current, fine: undefined }));
    setSaved(null);
    try {
      await onSaveDailyFine(amount);
      onUnsavedChange(false);
      setEditing(null);
      setSaved("fine");
    } catch (error) {
      setErrors((current) => ({ ...current, fine: error instanceof Error ? error.message : "Não foi possível salvar a multa." }));
    } finally {
      setSaving(null);
    }
  }

  async function submitCover(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving("cover");
    setErrors((current) => ({ ...current, cover: undefined }));
    setSaved(null);
    try {
      await onSaveDefaultCoverUrl(coverUrl);
      onUnsavedChange(false);
      setEditing(null);
      setSaved("cover");
    } catch (error) {
      setErrors((current) => ({ ...current, cover: error instanceof Error ? error.message : "Não foi possível salvar a imagem." }));
    } finally {
      setSaving(null);
    }
  }

  return <>
    <section className="page-heading">
      <div><span className="eyebrow"><span /> ADMINISTRAÇÃO</span><h1>Configurações da Biblioteca.</h1><p>Gerencie o nome e a identidade visual do acervo.</p></div>
    </section>
    <div className="library-settings-grid">
      <section className="library-setting-card">
        <div className="setting-card-heading"><span className="setting-icon"><LibraryBig size={19} /></span><div><h2>Nome da biblioteca</h2><p>Exibido nas áreas internas do sistema.</p></div></div>
        {editing === "name"
          ? <form className="setting-edit-form" onSubmit={(event) => void submitName(event)}>
            <FormField label="Nome"><input value={name} onChange={(event) => { setName(event.target.value); onUnsavedChange(event.target.value !== libraryName); }} maxLength={60} required /></FormField>
            {errors.name && <p className="form-error" role="alert">{errors.name}</p>}
            <div className="setting-actions"><button type="button" className="outline-button" disabled={saving !== null} onClick={() => cancelEdit("name")}>Cancelar</button><button className="primary-button" disabled={saving !== null || !name.trim()}>{saving === "name" ? "Salvando..." : "Salvar"}</button></div>
          </form>
          : <div className="setting-value-row"><strong>{libraryName}</strong><button className="outline-button" onClick={() => startEdit("name")} aria-label="Editar nome da biblioteca">Editar</button></div>}
        {saved === "name" && <p className="setting-saved" role="status">Nome da biblioteca salvo.</p>}
      </section>
      <section className="library-setting-card">
        <div className="setting-card-heading"><span className="setting-icon"><BookOpen size={19} /></span><div><h2>Imagem padrão dos livros</h2><p>Usada para livros sem capa ou quando a imagem própria falha.</p></div></div>
        {editing === "cover"
          ? <form className="setting-edit-form" onSubmit={(event) => void submitCover(event)}>
            <FormField label="URL da imagem"><input type="url" value={coverUrl} onChange={(event) => { setCoverUrl(event.target.value); onUnsavedChange(event.target.value !== defaultCoverUrl); }} placeholder="https://" /></FormField>
            {errors.cover && <p className="form-error" role="alert">{errors.cover}</p>}
            <CoverPreview url={coverUrl} />
            <div className="setting-actions"><button type="button" className="outline-button" disabled={saving !== null} onClick={() => cancelEdit("cover")}>Cancelar</button><button className="primary-button" disabled={saving !== null}>{saving === "cover" ? "Salvando..." : "Salvar"}</button></div>
          </form>
          : <div className="setting-value-row setting-cover-value">
            <CoverPreview url={defaultCoverUrl} />
            <button className="outline-button" onClick={() => startEdit("cover")} aria-label="Editar imagem padrão dos livros">Editar</button>
          </div>}
        {saved === "cover" && <p className="setting-saved" role="status">Imagem padrão salva.</p>}
      </section>
    </div>
    <section className="loan-settings-group">
      <div className="settings-category-heading"><h2>Configurações de Empréstimos</h2><p>Defina o prazo e a multa diária aplicados aos novos empréstimos.</p></div>
      <div className="library-settings-grid">
        <section className="library-setting-card">
          <div className="setting-card-heading"><span className="setting-icon"><History size={19} /></span><div><h2>Prazo de empréstimo</h2><p>O prazo novo vale para empréstimos aprovados após a alteração.</p></div></div>
          {editing === "duration"
            ? <form className="setting-edit-form" onSubmit={(event) => void submitDuration(event)}>
              <FormField label="Dias (1 a 365)"><input type="number" min="1" max="365" step="1" value={durationDraft} onChange={(event) => { setDurationDraft(event.target.value); onUnsavedChange(event.target.value === "" || Number(event.target.value) !== loanDurationDays); }} required /></FormField>
              {errors.duration && <p className="form-error" role="alert">{errors.duration}</p>}
              <div className="setting-actions"><button type="button" className="outline-button" disabled={saving !== null} onClick={() => cancelEdit("duration")}>Cancelar</button><button className="primary-button" disabled={saving !== null}>{saving === "duration" ? "Salvando..." : "Salvar"}</button></div>
            </form>
            : <div className="setting-value-row"><strong>{loanDurationDays} dias</strong><button className="outline-button" onClick={() => startEdit("duration")} aria-label="Editar prazo de empréstimo">Editar</button></div>}
          {saved === "duration" && <p className="setting-saved" role="status">Prazo de empréstimo salvo.</p>}
        </section>
        <section className="library-setting-card">
          <div className="setting-card-heading"><span className="setting-icon"><BookOpen size={19} /></span><div><h2>Multa por atraso</h2><p>Valor cobrado por dia após a data prevista de devolução.</p></div></div>
          {editing === "fine"
            ? <form className="setting-edit-form" onSubmit={(event) => void submitFine(event)}>
              <FormField label="Valor por dia (R$)"><input type="number" min="0" step="0.01" inputMode="decimal" value={fineDraft} onChange={(event) => { setFineDraft(event.target.value); onUnsavedChange(event.target.value === "" || Number(event.target.value) !== dailyFineAmount); }} required /></FormField>
              {errors.fine && <p className="form-error" role="alert">{errors.fine}</p>}
              <div className="setting-actions"><button type="button" className="outline-button" disabled={saving !== null} onClick={() => cancelEdit("fine")}>Cancelar</button><button className="primary-button" disabled={saving !== null}>{saving === "fine" ? "Salvando..." : "Salvar"}</button></div>
            </form>
            : <div className="setting-value-row"><strong>{formatCurrency(Math.round(dailyFineAmount * 100))} por dia</strong><button className="outline-button" onClick={() => startEdit("fine")} aria-label="Editar multa diária">Editar</button></div>}
          {saved === "fine" && <p className="setting-saved" role="status">Multa diária salva.</p>}
        </section>
      </div>
    </section>
  </>;
}

function CoverPreview({ url }: { url: string }) {
  return <div className="cover-preview">
    <span className="cover-preview-label">Prévia da imagem</span>
    <CoverImage
      imageUrl={url}
      defaultCoverUrl=""
      alt="Prévia da capa padrão"
      className="cover-preview-image"
      loading="eager"
      emptyLabel={<span>{url ? "Não foi possível carregar a imagem" : "Sem imagem configurada"}</span>}
    />
  </div>;
}

function ProfilePage({ user, defaultCoverUrl, onPhoneChange, onPasswordChange }: {
  user: AuthUser;
  defaultCoverUrl: string;
  onPhoneChange: (phone: string) => Promise<void>;
  onPasswordChange: (current: string, next: string) => Promise<void>;
}) {
  const [editingPassword, setEditingPassword] = useState(false);
  const [message, setMessage] = useState("");
  const [editingPhone, setEditingPhone] = useState(false);
  const [phoneMessage, setPhoneMessage] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const current = String(form.get("currentPassword"));
    const next = String(form.get("newPassword"));
    if (next !== String(form.get("confirmPassword"))) { setMessage("As senhas não coincidem."); return; }
    try { await onPasswordChange(current, next); setEditingPassword(false); setMessage(""); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Não foi possível alterar a senha."); }
  }
  return <>
    <section className="page-heading"><div><span className="eyebrow"><span /> SEU ESPAÇO</span><h1>Meu perfil.</h1><p>Seus dados de acesso e segurança.</p></div></section>
    <section className="profile-panel"><div className="profile-identity"><span className="profile-avatar">{initials(user.name)}</span><div><span className="profile-role">{user.role === "admin" ? "ADMINISTRADORA" : "LEITORA"}</span><h2>{user.name}</h2><p>{user.email}</p></div></div><div className="profile-fields"><div><span>CIM</span><strong>{user.username ?? "Não informado"}</strong></div><div><span>TELEFONE</span><strong>{user.phone || "Não informado"}</strong></div><div><span>GRAU</span><strong>{user.degree ?? 0}</strong></div></div>
      <div className="phone-settings"><div><span><strong>Telefone</strong><small>Informação de contato, sem verificação obrigatória.</small></span><button className="outline-button" onClick={() => setEditingPhone(!editingPhone)}>{editingPhone ? "Cancelar" : "Editar telefone"}</button></div>{editingPhone && <form className="library-name-form" onSubmit={async (event) => {
        event.preventDefault();
        const phone = String(new FormData(event.currentTarget).get("phone"));
        if (!isValidBrazilianPhone(phone)) { setPhoneMessage("Informe um telefone brasileiro válido com DDD."); return; }
        try { await onPhoneChange(phone); setEditingPhone(false); setPhoneMessage(""); }
        catch (error) { setPhoneMessage(error instanceof Error ? error.message : "Não foi possível atualizar o telefone."); }
      }}><FormField label="Telefone com DDD"><PhoneInput name="phone" defaultValue={user.phone ?? ""} required /></FormField>{phoneMessage && <p className="form-error">{phoneMessage}</p>}<button className="primary-button">Salvar telefone</button></form>}</div>
      <div className="profile-security"><div><span className="security-icon"><ShieldCheck size={19} /></span><span><strong>Senha e segurança</strong><small>Atualize sua senha periodicamente.</small></span></div><button className="outline-button" onClick={() => setEditingPassword(!editingPassword)}>{editingPassword ? "Cancelar" : "Alterar senha"}</button></div>
      {editingPassword && <form className="password-change-form" onSubmit={(event) => void submit(event)}><FormField label="Senha atual" icon={<LockKeyhole size={16} />}><input name="currentPassword" type="password" required /></FormField><FormField label="Nova senha" icon={<LockKeyhole size={16} />}><input name="newPassword" type="password" minLength={8} required /></FormField><FormField label="Confirmar nova senha" icon={<Check size={16} />}><input name="confirmPassword" type="password" minLength={8} required /></FormField>{message && <p className="form-error">{message}</p>}<button className="primary-button">Salvar nova senha</button></form>}
    </section>
    <LoanHistorySection kind="user" entityId={user.id} defaultCoverUrl={defaultCoverUrl} />
  </>;
}

function BookDialog({ book, busy, onClose, onSave }: { book: Book | null; busy: boolean; onClose: () => void; onSave: (input: BookInput) => Promise<void> }) {
  const [error, setError] = useState("");
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupMessage, setLookupMessage] = useState("");
  const [searchIsbn, setSearchIsbn] = useState(book?.isbn ?? "");
  const [lookupResult, setLookupResult] = useState<LookupResult | null>(null);
  const [importFields, setImportFields] = useState<Record<ImportField, boolean>>({ title: true, author: true, publisher: true, published_at: true, description: true, image_url: true, isbn: true });
  const lookupSequence = useRef(0);
  const [bookFields, setBookFields] = useState({
    title: book?.title ?? "",
    author: book?.author ?? "",
    publisher: book?.publisher ?? "",
    publishedAt: book?.published_at ?? "",
    isbn: book?.isbn ?? "",
    imageUrl: book?.image_url ?? "",
    description: book?.description ?? "",
  });
  const [format, setFormat] = useState<"physical" | "online">(book?.format ?? "physical");
  const [minimumDegree, setMinimumDegree] = useState(String(book?.minimum_degree ?? 0));
  const [degreeError, setDegreeError] = useState(
    book && !isValidDegree(book.minimum_degree)
      ? "O grau salvo está inválido. Informe um número inteiro entre 0 e 33."
      : "",
  );
  const canImport = lookupResult && (Object.keys(importFields) as ImportField[])
    .some((field) => Boolean(lookupResult[field] && importFields[field]));

  function changeMinimumDegree(value: string) {
    if (value === "") {
      setMinimumDegree("");
      setDegreeError("Informe um número inteiro entre 0 e 33.");
      return;
    }
    if (!/^\d+$/.test(value) || !isValidDegree(Number(value))) {
      setDegreeError("O grau mínimo precisa ser um número inteiro entre 0 e 33.");
      return;
    }
    setMinimumDegree(String(Number(value)));
    setDegreeError("");
    setError("");
  }

  function blockInvalidDegreeKeys(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (["e", "E", "+", "-", ".", ","].includes(event.key)) event.preventDefault();
  }

  function pasteMinimumDegree(event: ReactClipboardEvent<HTMLInputElement>) {
    event.preventDefault();
    changeMinimumDegree(event.clipboardData.getData("text").trim());
  }

  async function lookupByIsbn() {
    const isbn = searchIsbn.trim();
    if (!isbn) { setLookupMessage("Informe o ISBN para consultar."); return; }
    const sequence = ++lookupSequence.current;
    setLookupBusy(true);
    setLookupMessage("");
    setLookupResult(null);
    try {
      const result = await api<LookupResult>(`/api/books/lookup?isbn=${encodeURIComponent(isbn)}`);
      if (sequence !== lookupSequence.current) return;
      setLookupResult(result);
      setImportFields({ title: true, author: true, publisher: true, published_at: true, description: true, image_url: true, isbn: true });
    } catch (reason) {
      if (sequence === lookupSequence.current) setLookupMessage(reason instanceof Error ? reason.message : "Não foi possível consultar o Google Books.");
    } finally { if (sequence === lookupSequence.current) setLookupBusy(false); }
  }

  function useLookupResult() {
    if (!lookupResult) return;
    setBookFields((current) => applyLookupSelection(current, lookupResult, importFields));
    setLookupResult(null);
    setLookupMessage("Dados selecionados aplicados ao formulário. Para gravar, clique em salvar.");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const accessUrl = String(form.get("accessUrl")).trim();
    if (degreeError || !/^\d+$/.test(minimumDegree) || !isValidDegree(Number(minimumDegree))) {
      setError("O grau mínimo deve ser um número inteiro entre 0 e 33.");
      return;
    }
    if (format === "online" && !accessUrl) {
      setError("Informe o link de acesso para um livro online.");
      return;
    }
    try {
      await onSave({
        title: bookFields.title.trim(),
        author: bookFields.author.trim(),
        isbn: bookFields.isbn.trim() || null,
        stock: 0,
        format,
        access_url: format === "online" ? accessUrl : null,
        publisher: bookFields.publisher.trim(),
        published_at: bookFields.publishedAt.trim(),
        description: bookFields.description.trim() || null,
        minimum_degree: Number(minimumDegree),
        image_url: bookFields.imageUrl.trim() || null,
      });
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Erro ao salvar."); }
  }
  return <Modal title={book ? "Editar livro" : "Novo livro"} onClose={onClose}>
    <p className="modal-description">{book ? "Atualize as informações deste título." : "Inclua um novo título no catálogo da biblioteca."}</p>
    <form className="modal-form" onSubmit={(event) => void submit(event)}>
      <FormField label="Nome do livro"><input name="title" value={bookFields.title} onChange={(event) => setBookFields((current) => ({ ...current, title: event.target.value }))} required autoFocus placeholder="Nome do livro" /></FormField>
      <FormField label="Autor"><input name="author" value={bookFields.author} onChange={(event) => setBookFields((current) => ({ ...current, author: event.target.value }))} required placeholder="Nome do autor ou autora" /></FormField>
      <div className="form-row"><FormField label="Editora"><input name="publisher" value={bookFields.publisher} onChange={(event) => setBookFields((current) => ({ ...current, publisher: event.target.value }))} required /></FormField><FormField label="Data de publicação"><input name="publishedAt" type="date" value={bookFields.publishedAt} onChange={(event) => setBookFields((current) => ({ ...current, publishedAt: event.target.value }))} required /></FormField></div>
      <div className="format-choice"><span>Estado</span><div><button type="button" className={format === "physical" ? "active" : ""} onClick={() => setFormat("physical")}>Físico</button><button type="button" className={format === "online" ? "active" : ""} onClick={() => setFormat("online")}>Online</button></div></div>
      {format === "online" && <FormField label="Link de acesso"><input name="accessUrl" type="url" defaultValue={book?.access_url ?? ""} required placeholder="https://" /></FormField>}
      <FormField label="ISBN do livro (opcional)"><input name="isbn" value={bookFields.isbn} onChange={(event) => setBookFields((current) => ({ ...current, isbn: event.target.value }))} placeholder="978..." /></FormField>
      <div className="form-row">
        <div className="book-degree-field">
          <FormField label="Grau mínimo (0–33)"><input name="minimumDegree" type="number" inputMode="numeric" min="0" max="33" step="1" value={minimumDegree} onChange={(event) => changeMinimumDegree(event.target.value)} onKeyDown={blockInvalidDegreeKeys} onPaste={pasteMinimumDegree} aria-describedby={degreeError ? "book-degree-error" : undefined} aria-invalid={Boolean(degreeError)} required /></FormField>
          {degreeError && <p id="book-degree-error" className="form-error" role="alert">{degreeError}</p>}
        </div>
        <div className="isbn-lookup-field"><FormField label="ISBN para consulta"><input value={searchIsbn} onChange={(event) => { lookupSequence.current += 1; setLookupBusy(false); setLookupResult(null); setLookupMessage(""); setSearchIsbn(event.target.value); }} placeholder="978..." /></FormField><button type="button" className="outline-button isbn-lookup-button" onClick={() => void lookupByIsbn()} disabled={lookupBusy || busy}>{lookupBusy ? "Consultando..." : "Buscar ISBN"}</button></div>
      </div>
      {lookupResult && <section className="isbn-lookup-preview" aria-label="Dados encontrados no Google Books">
        <strong>Dados encontrados para conferência</strong>
        <p>Selecione o que deseja importar. Os dados atuais só mudam após clicar em “Utilizar dados deste livro”.</p>
        {([
          ["title", "Nome do livro", lookupResult.title],
          ["isbn", "ISBN do livro", lookupResult.isbn],
          ["author", "Autor", lookupResult.author],
          ["publisher", "Editora", lookupResult.publisher],
          ["published_at", "Data de publicação", lookupResult.published_at],
          ["description", "Descrição", lookupResult.description],
          ["image_url", "URL da capa", lookupResult.image_url],
        ] as const).map(([field, label, value]) => <label className="isbn-lookup-option" key={field}>
          <input type="checkbox" checked={Boolean(value) && importFields[field]} disabled={!value} onChange={(event) => setImportFields((current) => ({ ...current, [field]: event.target.checked }))} />
          <span><strong>{label}</strong><small>{value || "Não disponível no Google Books; valor atual preservado"}</small></span>
        </label>)}
        {lookupResult.image_url && <div className="book-form-cover-preview" aria-label="Prévia da capa encontrada"><CoverImage imageUrl={lookupResult.image_url} defaultCoverUrl="" alt="Capa encontrada no Google Books" className="book-form-cover-image" loading="eager" /></div>}
        <div className="isbn-lookup-actions"><button type="button" className="primary-button" onClick={useLookupResult} disabled={busy || !canImport}>Utilizar dados deste livro</button><button type="button" className="outline-button" onClick={() => { setLookupResult(null); setLookupMessage(""); }}>Descartar resultado</button></div>
      </section>}
      <FormField label="URL da imagem de capa (opcional)"><input name="imageUrl" type="url" value={bookFields.imageUrl} onChange={(event) => setBookFields((current) => ({ ...current, imageUrl: event.target.value }))} placeholder="https://" /></FormField>
      {bookFields.imageUrl && <div className="book-form-cover-preview" aria-label="Prévia da capa"><CoverImage imageUrl={bookFields.imageUrl} defaultCoverUrl="" alt="Prévia da capa do livro" className="book-form-cover-image" loading="eager" /></div>}
      <FormField label="Descrição (opcional)"><textarea name="description" value={bookFields.description} onChange={(event) => setBookFields((current) => ({ ...current, description: event.target.value }))} rows={3} placeholder="Breve descrição do livro" /></FormField>
      {error && <div className="form-error">{error}</div>}
      {lookupMessage && <div className={lookupMessage.startsWith("Dados") ? "form-success" : "form-error"}>{lookupMessage}</div>}
      <div className="modal-actions"><button type="button" className="outline-button" disabled={busy} onClick={onClose}>Cancelar</button><button className="primary-button" disabled={busy || Boolean(degreeError)}>{busy ? "Salvando..." : book ? "Salvar alterações" : "Adicionar ao acervo"}</button></div>
    </form>
  </Modal>;
}

function MemberDialog({ onClose, onSave }: { onClose: () => void; onSave: (input: { name: string; email: string; cin: string; phone: string; password: string }) => Promise<void> }) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const phone = String(form.get("phone"));
    if (!isValidBrazilianPhone(phone)) { setError("Informe um telefone brasileiro válido com DDD."); return; }
    if (String(form.get("password")) !== String(form.get("confirmPassword"))) { setError("As senhas não coincidem."); return; }
    setPending(true);
    try {
      await onSave({ name: String(form.get("name")), email: String(form.get("email")), cin: String(form.get("cin")), phone, password: String(form.get("password")) });
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível cadastrar."); }
    finally { setPending(false); }
  }
  return <Modal title="Adicionar pessoa" onClose={onClose}><p className="modal-description">Novos cadastros começam como usuários comuns.</p>
    <form className="modal-form" onSubmit={(event) => void submit(event)}>
      <FormField label="Nome completo"><input name="name" required autoFocus /></FormField>
      <FormField label="E-mail"><input name="email" type="email" required /></FormField>
      <div className="form-row">
        <FormField label="CIM · 6 dígitos"><input name="cin" inputMode="numeric" pattern="[0-9]{6}" minLength={6} maxLength={6} required /></FormField>
        <FormField label="Telefone"><PhoneInput name="phone" /></FormField>
      </div>
      <FormField label="Senha inicial"><input name="password" type="password" minLength={8} required /></FormField>
      <FormField label="Confirmar senha"><input name="confirmPassword" type="password" minLength={8} required /></FormField>
      {error && <div className="form-error">{error}</div>}
      <div className="modal-actions">
        <button type="button" className="outline-button" onClick={onClose}>Cancelar</button>
        <button className="primary-button" disabled={pending}>{pending ? "Criando..." : "Criar conta"}</button>
      </div>
    </form>
  </Modal>;
}

function PhoneDialog({ member, onClose, onSave }: { member: Member; onClose: () => void; onSave: (phone: string) => Promise<void> }) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const phone = String(new FormData(event.currentTarget).get("phone"));
    if (!isValidBrazilianPhone(phone)) { setError("Informe um telefone brasileiro válido com DDD."); return; }
    setPending(true);
    try { await onSave(phone); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível atualizar o telefone."); }
    finally { setPending(false); }
  }
  return <Modal title="Editar telefone" onClose={onClose}>
    <p className="modal-description">Atualize o telefone de <strong>{member.name}</strong>.</p>
    <form className="modal-form" onSubmit={(event) => void submit(event)}>
      <FormField label="Telefone com DDD"><PhoneInput name="phone" defaultValue={member.phone ?? ""} required /></FormField>
      {error && <div className="form-error">{error}</div>}
      <div className="modal-actions"><button type="button" className="outline-button" onClick={onClose}>Cancelar</button><button className="primary-button" disabled={pending}>{pending ? "Salvando..." : "Salvar telefone"}</button></div>
    </form>
  </Modal>;
}

function PasswordDialog({ member, onClose, onSave }: { member: Member; onClose: () => void; onSave: (password: string) => Promise<void> }) {
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password"));
    if (password !== String(form.get("confirmPassword"))) { setError("As senhas não coincidem."); return; }
    try { await onSave(password); } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível redefinir."); }
  }
  return <Modal title="Redefinir senha" onClose={onClose}><p className="modal-description">Defina uma nova senha para <strong>{member.name}</strong>. A senha não será exibida novamente.</p>
    <form className="modal-form" onSubmit={(event) => void submit(event)}><FormField label="Nova senha"><input name="password" type="password" minLength={8} required autoFocus /></FormField><FormField label="Confirmar nova senha"><input name="confirmPassword" type="password" minLength={8} required /></FormField>{error && <div className="form-error">{error}</div>}<div className="modal-actions"><button type="button" className="outline-button" onClick={onClose}>Cancelar</button><button className="primary-button">Redefinir senha</button></div></form>
  </Modal>;
}

function Modal({ title, badge, className = "", closeBlocked = false, onClose, children }: {
  title: string;
  badge?: string;
  className?: string;
  closeBlocked?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  const closeBlockedRef = useRef(closeBlocked);
  onCloseRef.current = onClose;
  closeBlockedRef.current = closeBlocked;

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousBodyOverflow = document.body.style.overflow;
    const previousDocumentOverflow = document.documentElement.style.overflow;
    const previousScrollY = window.scrollY;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";

    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        if (!closeBlockedRef.current) {
          event.preventDefault();
          onCloseRef.current();
        }
        return;
      }
      if (event.key !== "Tab") return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(
        'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
      )).filter((element) => element.getClientRects().length > 0);
      if (focusable.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    }

    window.addEventListener("keydown", onKey);
    const initialFocus = dialogRef.current?.querySelector<HTMLElement>(".modal-close") ?? dialogRef.current;
    initialFocus?.focus();
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousBodyOverflow;
      document.documentElement.style.overflow = previousDocumentOverflow;
      if (previousFocus?.isConnected) previousFocus.focus();
      window.scrollTo(0, previousScrollY);
    };
  }, []);

  return createPortal(
    <div
      className="modal-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget && !closeBlockedRef.current) onCloseRef.current();
      }}
    >
      <section
        ref={dialogRef}
        className={`modal ${className}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <div className="modal-heading">
          <div className="modal-heading-copy">
            <span className="form-kicker">ACERVO</span>
            <h2 id={titleId}>{title}</h2>
            {badge && <span className={`modal-book-type modal-book-type-${badge.toLowerCase()}`}>{badge}</span>}
          </div>
          <button type="button" className="icon-button modal-close" aria-label="Fechar" disabled={closeBlocked} onClick={() => onCloseRef.current()}><X size={19} /></button>
        </div>
        <div className="modal-body">{children}</div>
      </section>
    </div>,
    document.body,
  );
}

function FormField({ label, icon, children }: { label: string; icon?: ReactNode; children: ReactNode }) {
  return <label className="form-field"><span>{label}</span><span className="input-shell">{icon && <span className="input-icon">{icon}</span>}{children}</span></label>;
}

function NavButton({ active, icon, children, onClick }: { active: boolean; icon: ReactNode; children: ReactNode; onClick: () => void }) {
  const label = typeof children === "string" ? children : undefined;
  return <button className={`nav-item ${active ? "nav-active" : ""}`} onClick={onClick} aria-label={label} title={label}>{icon}<span>{children}</span>{active && <i />}</button>;
}

function EmptyState({ title, text }: { title: string; text: string }) {
  return <div className="empty-state"><span><BookOpen size={22} /></span><strong>{title}</strong><p>{text}</p></div>;
}

function formatDate(value: string) {
  const date = new Date(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(date);
}

function friendlySeverity(level: SystemLog["level"]) {
  return level === "error" ? "Erro" : level === "warning" ? "Atenção" : "Informação";
}

function friendlyFeature(value: string) {
  const labels: Record<string, string> = {
    "Cadastro de livros": "Cadastro de livros",
    "Edição de livros": "Edição de livros",
    "Exclusão de livros": "Exclusão de livros",
    "Consulta de empréstimos": "Consulta de empréstimos",
    "Solicitação de empréstimo": "Solicitação de empréstimo",
    "Decisão de solicitação": "Aprovação de empréstimos",
    "Solicitação de devolução": "Solicitação de devolução",
    "Confirmação de devolução": "Confirmação de devolução",
    "Gerenciamento de usuários": "Gerenciamento de usuários",
    "Perfil do usuário": "Perfil do usuário",
    "Autenticação": "Entrada e autenticação",
    "Backend": "Processamento do sistema",
  };
  return labels[value] ?? value;
}

function friendlyLogMessage(log: SystemLog) {
  const message = (log.description || log.message).toLowerCase();
  if (message.includes("autenticação") && log.status_code === 401) {
    return "Uma tentativa de entrar não foi aceita.";
  }
  if (message.includes("autenticação") && log.status_code === 403) {
    return "Uma tentativa de acesso foi bloqueada.";
  }
  if (message.includes("sem permissão") || message.includes("permissão")) {
    return "Um usuário tentou acessar uma funcionalidade sem permissão.";
  }
  if (message.includes("banco") || message.includes("database") || message.includes("d1")) {
    return "Não foi possível concluir uma operação de armazenamento.";
  }
  if (message.includes("falha") && log.status_code && log.status_code >= 500) {
    return "Ocorreu um erro interno ao processar esta solicitação.";
  }
  if (message.includes("payload rejeitou")) {
    return "Os dados enviados estavam incompletos ou inválidos.";
  }
  return log.description || log.message;
}

function initials(name: string) {
  return name.split(/\s+/).slice(0, 2).map((part) => part[0] ?? "").join("").toUpperCase();
}


export default App;
