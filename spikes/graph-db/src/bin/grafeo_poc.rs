use anyhow::Result;
use grafeo::GrafeoDB;

fn main() -> Result<()> {
    let db = GrafeoDB::new_in_memory();
    let session = db.session();

    session.execute("INSERT (:Person {id: 'lawliet', name: 'Lawliet'})")?;
    session.execute("INSERT (:Person {id: 'li', name: '李四'})")?;
    session.execute("INSERT (:Product {id: 'product-a', name: '产品 A'})")?;
    session.execute("INSERT (:Project {id: 'atlas', name: '项目 Atlas'})")?;

    session.execute(
        "MATCH (p:Person {id: 'lawliet'}), (prod:Product {id: 'product-a'})          INSERT (p)-[:WORKS_ON {valid_from: '2026-01-01', confidence: 1.0}]->(prod)",
    )?;
    session.execute(
        "MATCH (p:Person {id: 'li'}), (prod:Product {id: 'product-a'})          INSERT (p)-[:OWNS {valid_from: '2026-09-01', confidence: 0.95}]->(prod)",
    )?;
    session.execute(
        "MATCH (p:Person {id: 'lawliet'}), (project:Project {id: 'atlas'})          INSERT (p)-[:WORKS_ON {valid_from: '2026-06-01', confidence: 0.9}]->(project)",
    )?;
    session.execute(
        "MATCH (p:Person {id: 'li'}), (project:Project {id: 'atlas'})          INSERT (p)-[:PARTNER_OF {valid_from: '2026-06-01', confidence: 0.8}]->(project)",
    )?;

    let owner = session.execute(
        "MATCH (p:Person)-[r:OWNS]->(prod:Product {id: 'product-a'})          RETURN p.id, p.name, r.valid_from, r.confidence",
    )?;
    println!("product_owner rows:");
    for row in owner.rows() {
        println!("{row:?}");
    }

    let route = session.execute(
        "MATCH (me:Person {id: 'lawliet'})-[:WORKS_ON]->(prod:Product {id: 'product-a'})<-[:OWNS]-(owner:Person)          RETURN owner.id, owner.name",
    )?;
    println!("issue_routing rows:");
    for row in route.rows() {
        println!("{row:?}");
    }

    let context = session.execute(
        "MATCH (me:Person {id: 'lawliet'})-[:WORKS_ON]->(target)          RETURN target.id, target.name",
    )?;
    println!("context rows:");
    for row in context.rows() {
        println!("{row:?}");
    }

    println!("grafeo_poc=ok");
    Ok(())
}
